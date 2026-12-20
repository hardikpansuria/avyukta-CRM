import { NextResponse } from "next/server";

import { verifyOrgSession } from "@/lib/auth/verify-org-session";
import { requireOrgPermission } from "@/lib/auth/permissions";
import { requireOwnedMutation } from "@/lib/auth/data-scope";
import { logCustomerActivity } from "@/lib/customers/activity";
import { logRevisionAudit } from "@/lib/quotations/revisions";
import {
  revisedTotalMatches,
  validateRevisionPurpose,
} from "@/lib/quotations/revision-acceptance-review";
import { canTransitionQuotationStatus } from "@/lib/quotations/status-transitions";
import { syncCustomerQuotationPricing } from "@/lib/quotations/sync-customer-quotation-pricing";
import { createAdminClient } from "@/lib/supabase/admin";

function jsonError(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

export async function PATCH(
  request: Request,
  context: RouteContext<"/api/org/quotations/[id]/status">,
) {
  const session = await verifyOrgSession();

  if (!session) return jsonError("Unauthorized", 401);
  const denied = await requireOrgPermission(session, "quotations", "edit");
  if (denied) return denied;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid request body", 400);
  }

  const requestedStatus = (body as Record<string, unknown>)?.status;
  const confirmedTotal = (body as Record<string, unknown>)?.confirmed_total;
  if (typeof requestedStatus !== "string" || !requestedStatus.trim()) {
    return jsonError("Status is required", 400);
  }

  const nextStatus = requestedStatus.trim();
  const { id } = await context.params;
  const admin = createAdminClient();
  const { data: existingQuotation, error: existingError } = await admin
    .from("quotations")
    .select("*")
    .eq("id", id)
    .eq("org_id", session.org_id)
    .maybeSingle();

  if (existingError) return jsonError("Unable to validate quotation", 500);
  if (!existingQuotation) return jsonError("Quotation not found", 404);
  const scopeDenied = await requireOwnedMutation(
    session,
    "quotations",
    [existingQuotation.sales_rep_id as string | null],
  );
  if (scopeDenied) return scopeDenied;

  const currentStatus = String(existingQuotation.status ?? "draft");
  // Keep this separate from the ordinary forward-only status changes.
  if (currentStatus === "accepted" && nextStatus === "sent") {
    const jobId = (body as Record<string, unknown>).undo_pending_job_id;
    if (typeof jobId !== "string" || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(jobId)) {
      return jsonError("Confirm the specific PO Pending job to undo acceptance.", 409);
    }
    const { data, error } = await admin.rpc("undo_pending_acceptance", {
      p_org: session.org_id,
      p_quotation: id,
      p_job: jobId,
      p_actor: session.user.id,
      p_sales_rep: existingQuotation.sales_rep_id ?? null,
    });
    if (error || !data) {
      if (error?.code === "23503" || error?.code === "P0001") {
        return jsonError("This job has changed or has linked records. Refresh the quotation before trying again.", 409);
      }
      return jsonError("Unable to undo acceptance. Refresh to verify the current status.", 500);
    }
    return NextResponse.json({ quotation: data, acceptance_undone: true });
  }

  if (currentStatus === nextStatus) {
    return NextResponse.json({
      quotation: existingQuotation,
      message: "Quotation status is unchanged",
      job_created: false,
      job: null,
    });
  }

  if (!canTransitionQuotationStatus(currentStatus, nextStatus)) {
    return jsonError(
      `Quotation status cannot change from ${currentStatus} to ${nextStatus}`,
      409,
    );
  }

  if (currentStatus === "draft" && nextStatus === "sent") {
    const syncResult = await syncCustomerQuotationPricing({
      orgId: session.org_id,
      quotationId: id,
      actorId: session.user.id,
      adminClient: admin,
    });

    if (syncResult.error) {
      console.error("Unable to synchronize customer quotation", syncResult.error);
      return jsonError("Unable to synchronize the customer quotation draft", 500);
    }
  }

  const isAcceptance = currentStatus === "sent" && nextStatus === "accepted";
  let existingJob: {
    id: string;
    job_number?: string | null;
    job_status?: string | null;
    latest_accepted_quotation_id?: string | null;
  } | null = null;
  if (isAcceptance && existingQuotation.quotation_series_id) {
    const { data: job, error: jobError } = await admin
      .from("jobs")
      .select("id,job_number,job_status,latest_accepted_quotation_id")
      .eq("org_id", session.org_id)
      .eq("quotation_series_id", existingQuotation.quotation_series_id)
      .maybeSingle();
    if (jobError) return jsonError("Unable to validate the existing job", 500);
    existingJob = job;
  }

  const isPostAcceptanceRevision = Boolean(
    isAcceptance &&
      existingJob?.latest_accepted_quotation_id &&
      existingJob.latest_accepted_quotation_id !== id,
  );
  let previousAcceptedTotal: number | null = null;
  if (isPostAcceptanceRevision) {
    const purposeError = validateRevisionPurpose(
      existingQuotation.revision_purpose,
    );
    if (purposeError) {
      return jsonError(
        "This revision does not have a valid purpose. Create a new revision with a clear reason before accepting it.",
        409,
      );
    }
    if (!revisedTotalMatches(confirmedTotal, existingQuotation.grand_total_after_tax)) {
      return jsonError(
        "Enter the exact revised total amount to confirm this accepted revision",
        400,
      );
    }

    const { data: previousAccepted, error: previousAcceptedError } = await admin
      .from("quotations")
      .select("grand_total_after_tax")
      .eq("org_id", session.org_id)
      .eq("id", existingJob!.latest_accepted_quotation_id!)
      .maybeSingle();
    if (previousAcceptedError || !previousAccepted) {
      return jsonError("Unable to validate the previous accepted revision", 500);
    }
    previousAcceptedTotal = Number(previousAccepted.grand_total_after_tax ?? 0);
  }

  const { data: quotation, error: updateError } = await admin
    .from("quotations")
    .update({ status: nextStatus, updated_by: session.user.id })
    .eq("id", id)
    .eq("org_id", session.org_id)
    .eq("status", currentStatus)
    .select("*")
    .maybeSingle();

  if (updateError) {
    if (updateError.code === "23514") return jsonError(updateError.message, 409);
    console.error("Unable to update quotation status", {
      code: updateError.code,
      message: updateError.message,
    });
    return jsonError("Unable to update quotation status", 500);
  }

  if (!quotation) {
    return jsonError(
      "Quotation status changed while this request was being processed. Refresh and try again.",
      409,
    );
  }

  if (nextStatus === "sent") {
    await logCustomerActivity(admin, {
      org_id: session.org_id,
      customer_id: String(quotation.customer_id),
      activity_type: "quote_sent",
      description: `Quotation ${quotation.quotation_number} sent`,
      actor_id: session.user.id,
      linked_record_type: "quotation",
      linked_record_id: id,
      linked_record_number: quotation.quotation_number,
    });
  }

  await logRevisionAudit(admin, quotation, session.user.id, "status_changed", {
    previous_status: currentStatus,
    new_status: nextStatus,
    ...(isPostAcceptanceRevision
      ? {
          revision_purpose: quotation.revision_purpose,
          previous_accepted_total: previousAcceptedTotal,
          revised_total: Number(quotation.grand_total_after_tax ?? 0),
          amount_difference:
            Number(quotation.grand_total_after_tax ?? 0) -
            Number(previousAcceptedTotal ?? 0),
          total_confirmation_entered: Number(confirmedTotal),
        }
      : {}),
  });

  let operationalJob: {
    id: string;
    job_number?: string | null;
    job_status?: string | null;
  } | null = null;
  const jobWasCreated = isAcceptance && !existingJob;
  const jobWasUpdated = isAcceptance && Boolean(existingJob);

  if (isAcceptance && quotation.quotation_series_id) {
    const { data: job, error: jobError } = await admin
      .from("jobs")
      .select("id,job_number,job_status")
      .eq("org_id", session.org_id)
      .eq("quotation_series_id", quotation.quotation_series_id)
      .maybeSingle();

    if (jobError) {
      console.error("Quotation accepted but job confirmation lookup failed", {
        code: jobError.code,
        message: jobError.message,
      });
    } else {
      operationalJob = job;
    }
  }

  return NextResponse.json({
    quotation,
    message:
      jobWasCreated && operationalJob
        ? "Quotation accepted and Job on the Go created"
        : jobWasUpdated && operationalJob
          ? "Quotation revision accepted and existing Job on the Go updated"
        : "Quotation status updated",
    job_created: jobWasCreated && Boolean(operationalJob),
    job_updated: jobWasUpdated && Boolean(operationalJob),
    job: operationalJob,
  });
}
