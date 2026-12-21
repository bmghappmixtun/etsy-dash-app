"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import type { ManagedListing } from "@/lib/etsy/client";

export default function ListingsPage() {
  const [offset, setOffset] = useState(0);
  const [items, setItems] = useState<ManagedListing[]>([]);
  const [count, setCount] = useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/listings?offset=${offset}`, { signal: controller.signal, cache: "no-store" })
      .then(async r => {
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || "Unable to load listings.");
        setItems(data.results); setCount(data.count);
      })
      .catch(e => { if (!controller.signal.aborted) setError(e.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [offset]);
  function changePage(next: number) {
    setLoading(true); setError(""); setOffset(next);
  }
  return <div className="mx-auto max-w-5xl space-y-5 p-6">
    <h1 className="text-2xl font-semibold">Etsy listings</h1>
    <p className="text-sm text-muted-foreground">Manage active listings for the connected shop.</p>
    {error && <p role="alert" className="text-red-600">{error}</p>}
    {loading ? <p>Loading…</p> : !error && <>
      <div className="divide-y rounded-lg border bg-card">
        {items.map(item => <Link key={item.listing_id} href={`/listings/${item.listing_id}`}
          className="flex items-center gap-4 p-3 hover:bg-accent">
          {item.images?.[0]?.url_570xN && <Image unoptimized width={64} height={64} alt="" src={item.images[0].url_570xN} className="h-16 w-16 rounded object-cover" />}
          <span>{item.title}<span className="block text-xs text-muted-foreground">{item.listing_id}</span></span>
        </Link>)}
        {!items.length && <p className="p-4">No active listings found.</p>}
      </div>
      <div className="flex items-center gap-4">
        <button disabled={offset === 0} onClick={() => changePage(Math.max(0, offset - 50))}>Previous</button>
        <span>{count ? offset + 1 : 0}–{Math.min(offset + items.length, count)} of {count}</span>
        <button disabled={offset + 50 >= count} onClick={() => changePage(offset + 50)}>Next</button>
      </div>
    </>}
  </div>;
}
