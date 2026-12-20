import Link from "next/link";

export function QuotationLink({ quotation }: {
  quotation?: { id: string; quotation_number?: string | null } | null;
}) {
  if (!quotation?.id || !quotation.quotation_number) return <>{quotation?.quotation_number ?? "-"}</>;
  return (
    <Link
      className="font-medium text-primary underline underline-offset-4 hover:opacity-75"
      href={`/dashboard/quotations/${quotation.id}`}
      prefetch={false}
    >
      {quotation.quotation_number}
    </Link>
  );
}
