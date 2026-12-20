"use client";

import { BellIcon } from "lucide-react";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";

type Notice = {
  id: string;
  title: string;
  message: string | null;
  href: string | null;
  created_at: string;
  read_at: string | null;
};

export function NotificationBell() {
  const router = useRouter();
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(0);
  const params = useSearchParams();
  useEffect(() => {
    if (params.get("notifications") === "1") {
      setOpen(true);
      setPage(0);
      router.replace("/dashboard", { scroll: false });
    }
  }, [params, router]);
  const [data, setData] = useState<{ rows: Notice[]; unread: number; more: boolean }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const generation = useRef(0);
  const load = useCallback(async () => {
    const token = ++generation.current;
    try {
      const response = await fetch("/api/org/notifications?page=" + page, { cache: "no-store" });
      if (!response.ok) throw new Error();
      const result = await response.json();
      if (generation.current === token) {
        setData(result);
        setError("");
      }
    } catch {
      if (generation.current === token) setError("Could not load notifications.");
    }
  }, [page]);

  useEffect(() => {
    window.addEventListener("focus", load);
    const interval = window.setInterval(() => { if (!document.hidden) void load(); }, 60000);
    void load();
    return () => {
      window.removeEventListener("focus", load);
      window.clearInterval(interval);
    };
  }, [load, path, open]);

  async function mark(row?: Notice, navigate = false) {
    setBusy(true);
    try {
      if (!row?.read_at) {
        const result = await fetch("/api/org/notifications", {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(row ? { id: row.id } : { all: true }),
        });
        if (!result.ok) throw new Error();
        await load();
        if (path === '/dashboard' && !navigate) router.refresh();
      }
      if (navigate && row?.href) {
        setOpen(false);
        router.push(row.href);
      }
    } catch {
      setError("Could not mark notifications as read. Please retry.");
    } finally {
      setBusy(false);
    }
  }

  return <>
    <Button variant="outline" size="icon" className="relative shrink-0 md:fixed md:left-50 md:top-7 md:z-40"
      aria-label={`Notifications, ${data?.unread ?? 0} unread`}
      onClick={() => { setPage(0); setOpen(true); }}>
      <BellIcon />
      {!!data?.unread && <span className="absolute -right-2 -top-2 rounded-full bg-red-600 px-1.5 text-xs font-semibold text-white">
        {data.unread > 99 ? "99+" : data.unread}
      </span>}
    </Button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogTitle>Notifications</DialogTitle>
        <DialogDescription>Open an invoice or request in read-only mode.</DialogDescription>
        <div className="flex items-center justify-between text-sm">
          <span>{data?.unread ?? 0} unread</span>
          <Button variant="outline" size="sm" disabled={busy || !data?.unread} onClick={() => void mark()}>Mark all as read</Button>
        </div>
        {error && <p role="alert">{error}</p>}
        {!data && !error && <p>Loading…</p>}
        {data?.rows.length === 0 && <p>No notifications.</p>}
        <ul className="divide-y">
          {data?.rows.map(row => <li key={row.id} className="py-3 text-sm">
            <button className="block w-full text-left enabled:cursor-pointer enabled:hover:underline"
              disabled={busy || !row.href} onClick={() => void mark(row, true)}>
              <span className={row.read_at ? "text-muted-foreground" : "font-semibold"}>
                {!row.read_at && <span className="mr-2 inline-block size-2 rounded-full bg-blue-600" />}
                {row.title}
              </span>
              <span className="block text-muted-foreground">{row.message}</span>
            </button>
            <div className="mt-1 flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
              {new Date(row.created_at).toLocaleString()}
              {!row.read_at && <button className="cursor-pointer underline" disabled={busy} onClick={() => void mark(row)}>Mark as read</button>}
            </div>
          </li>)}
        </ul>
        <div className="flex justify-between">
          <Button variant="ghost" disabled={!page || busy} onClick={() => setPage(page - 1)}>Previous</Button>
          <Button variant="ghost" disabled={!data?.more || busy} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      </DialogContent>
    </Dialog>
  </>;
}
