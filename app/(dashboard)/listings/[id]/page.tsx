"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import type { ManagedListing } from "@/lib/etsy/client";

type Edit = { id: string; kind: string; status: string; createdAt: string; before: unknown; requested: unknown };
type Changes = { title?: string; description?: string; tags?: string[] };
const fieldClass = "w-full rounded-md border bg-background p-2";

export default function ListingEditor() {
  const { id } = useParams<{ id: string }>();
  const [listing, setListing] = useState<ManagedListing | null>(null);
  const [history, setHistory] = useState<Edit[]>([]);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [tags, setTags] = useState("");
  const [preview, setPreview] = useState<Changes | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  function apply(item: ManagedListing) {
    setListing(item); setTitle(item.title); setDescription(item.description); setTags(item.tags.join(", "));
  }
  async function load() {
    const r = await fetch(`/api/listings/${id}`, { cache: "no-store" });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || "Unable to load listing.");
    apply(data.listing); setHistory(data.history);
  }
  useEffect(() => {
    let active = true;
    fetch(`/api/listings/${id}`, { cache: "no-store" }).then(async r => {
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || "Unable to load listing.");
      if (active) { apply(data.listing); setHistory(data.history); }
    }).catch(e => { if (active) setMessage(e.message); });
    return () => { active = false; };
  }, [id]);

  function review() {
    if (!listing) return;
    const parsed = tags.split(",").map(t => t.trim()).filter(Boolean);
    if (!title.trim() || title.trim().length > 140 || !description.trim() ||
      parsed.length > 13 || parsed.some(t => t.length > 20) ||
      new Set(parsed.map(t => t.toLowerCase())).size !== parsed.length) {
      setMessage("Check the title, description and tags. Use up to 13 unique tags, 20 characters each."); return;
    }
    const changes: Changes = {};
    if (title.trim() !== listing.title) changes.title = title.trim();
    if (description.trim() !== listing.description) changes.description = description.trim();
    if (JSON.stringify(parsed) !== JSON.stringify(listing.tags)) changes.tags = parsed;
    if (!Object.keys(changes).length) { setMessage("No changes to save."); return; }
    setMessage(""); setPreview(changes);
  }
  async function save() {
    if (!preview || busy) return;
    setBusy(true);
    try {
      const r = await fetch(`/api/listings/${id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(preview),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error);
      apply(data.listing); setPreview(null);
      setMessage(data.verified ? "Changes saved and verified on Etsy." : "Etsy returned different values. Review the listing.");
      await load();
    } catch (e) { setMessage(e instanceof Error ? e.message : "Save unconfirmed. Reload before retrying."); }
    finally { setBusy(false); }
  }
  async function upload() {
    if (!file || busy) return;
    setBusy(true);
    try {
      const body = new FormData(); body.set("image", file);
      const r = await fetch(`/api/listings/${id}/images`, { method: "POST", body });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error);
      setFile(null); setMessage("Image uploaded. Review the photo order on Etsy."); await load();
    } catch (e) { setMessage(e instanceof Error ? e.message : "Upload unconfirmed. Check Etsy before retrying."); }
    finally { setBusy(false); }
  }
  return <div className="mx-auto max-w-3xl space-y-5 p-6">
    <Link href="/listings" className="text-sm underline">Back to listings</Link>
    <h1 className="text-2xl font-semibold">Edit listing {id}</h1>
    {message && <p role="status" className="rounded border p-3">{message}</p>}
    {listing && <>
      <fieldset disabled={busy || !!preview} className="space-y-4">
        <label className="block">Title<input className={fieldClass} value={title} maxLength={140} onChange={e => setTitle(e.target.value)} /></label>
        <label className="block">Description<textarea className={fieldClass} rows={12} value={description} onChange={e => setDescription(e.target.value)} /></label>
        <label className="block">Tags, comma separated<textarea className={fieldClass} rows={3} value={tags} onChange={e => setTags(e.target.value)} /></label>
        <button className="rounded bg-primary px-4 py-2 text-primary-foreground" onClick={review}>Review changes</button>
      </fieldset>
      {preview && <section className="space-y-3 rounded border p-4">
        <h2 className="font-semibold">Review before sending to Etsy</h2>
        {Object.entries(preview).map(([key, value]) => <div key={key}>
          <h3 className="font-medium">{key}</h3>
          <p className="whitespace-pre-wrap text-sm text-muted-foreground">Before: {Array.isArray(listing[key as keyof Changes]) ? (listing[key as keyof Changes] as string[]).join(", ") : String(listing[key as keyof Changes])}</p>
          <p className="whitespace-pre-wrap text-sm">After: {Array.isArray(value) ? value.join(", ") : value}</p>
        </div>)}
        <button disabled={busy} className="rounded bg-primary px-4 py-2 text-primary-foreground" onClick={save}>Send to Etsy</button>
        <button disabled={busy} className="ml-4" onClick={() => setPreview(null)}>Cancel</button>
      </section>}
      <section className="space-y-3 rounded border p-4">
        <h2 className="font-semibold">Photos</h2>
        <div className="flex flex-wrap gap-2">{listing.images?.map(i => i.url_570xN &&
          <Image unoptimized width={80} height={80} key={i.listing_image_id} src={i.url_570xN} alt={`Photo ${i.rank}`} className="h-20 w-20 rounded object-cover" />)}</div>
        <input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy}
          onChange={e => setFile(e.target.files?.[0] ?? null)} />
        {file && <button disabled={busy} className="block rounded border px-3 py-2" onClick={upload}>Upload {file.name} to Etsy</button>}
      </section>
      <section className="space-y-2">
        <h2 className="font-semibold">Edit history</h2>
        {!history.length && <p className="text-sm text-muted-foreground">No recorded edits.</p>}
        {history.map(h => <details key={h.id} className="rounded border p-3">
          <summary>{new Date(h.createdAt).toLocaleString()} · {h.kind} · {h.status}</summary>
          <pre className="overflow-auto whitespace-pre-wrap text-xs">{JSON.stringify({ before: h.before, requested: h.requested }, null, 2)}</pre>
        </details>)}
      </section>
    </>}
  </div>;
}
