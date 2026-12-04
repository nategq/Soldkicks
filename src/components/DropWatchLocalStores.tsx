"use client";

import { useId, useState, type FormEvent } from "react";
import { releaseLocalStoreLinks } from "@/lib/dropwatch-retail-links";

export default function DropWatchLocalStores() {
  const zipId = useId();
  const errorId = useId();
  const [zip, setZip] = useState("");
  const [location, setLocation] = useState<Parameters<typeof releaseLocalStoreLinks>[0]>({});
  const [message, setMessage] = useState("");
  const [locating, setLocating] = useState(false);

  function useZip(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = zip.trim();
    if (!/^\d{5}$/.test(value)) {
      setMessage("Enter a 5-digit US ZIP code.");
      return;
    }
    setLocation({ zip: value });
    setMessage("Updated store links for ZIP " + value + ".");
  }

  function useLocation() {
    if (!navigator.geolocation) {
      setMessage("Location is unavailable. You can search by ZIP code instead.");
      return;
    }
    setMessage("Waiting for location permission…");
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setLocation({ latitude: coords.latitude, longitude: coords.longitude });
        setMessage("Updated store links for your approximate location.");
        setLocating(false);
      },
      () => {
        setMessage("Couldn’t get your location. You can search by ZIP code instead.");
        setLocating(false);
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 },
    );
  }

  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">Closest stores near you</h2>
      <form className="flex flex-wrap items-end gap-2" onSubmit={useZip} noValidate>
        <div>
          <label htmlFor={zipId} className="mb-1 block text-sm">US ZIP code</label>
          <input id={zipId} type="text" inputMode="numeric" autoComplete="postal-code"
            maxLength={5} value={zip} onChange={(event) => setZip(event.target.value)}
            aria-describedby={errorId}
            placeholder="e.g. 10001"
            className="w-28 rounded-lg border border-white/20 bg-transparent px-3 py-2 text-sm" />
        </div>
        <button type="submit" disabled={locating} className="rounded-lg border border-white/20 px-3 py-2 text-sm font-semibold disabled:opacity-50">Find stores</button>
        <button type="button" onClick={useLocation} disabled={locating}
          className="rounded-lg border border-white/20 px-3 py-2 text-sm font-semibold disabled:opacity-50">Use My Location</button>
      </form>
      <p role="status" id={errorId} className="text-sm">{message}</p>
      <p className="text-xs opacity-80">SoldKicks doesn’t save this location. Opening a map link shares ZIP or approximate location with Google Maps. Links don’t confirm stock or launch participation.</p>
      <ul className="flex flex-wrap gap-2">
        {releaseLocalStoreLinks(location).map(({ label, href }) => (
          <li key={href}>
            <a href={href} target="_blank" rel="noopener noreferrer"
              className="block rounded-lg border border-white/20 px-3 py-2 text-sm underline underline-offset-2">{label}</a>
          </li>
        ))}
      </ul>
    </section>
  );
}
