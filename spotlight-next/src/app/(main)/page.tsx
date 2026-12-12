import type { Metadata } from "next";
import { Suspense } from "react";
import HomeClient from "./HomeClient";
import { SITE_URL } from "@/lib/siteUrl";

// Added 2026-12-12 per Cyril (Search Console: "Duplicate without
// user-selected canonical" for /?fbclid=... links from Facebook).
// The homepage's content lives in a "use client" file, which cannot
// export metadata, so this small server page wraps it and declares the
// one real address of the homepage. Any tracking add-on such as
// ?fbclid=... now points back to the clean homepage address.
// The title and description stay as set in the root layout.
export const metadata: Metadata = {
  alternates: {
    canonical: `${SITE_URL}/`,
  },
};

export default function Page() {
  return (
    <Suspense fallback={null}>
      <HomeClient />
    </Suspense>
  );
}
