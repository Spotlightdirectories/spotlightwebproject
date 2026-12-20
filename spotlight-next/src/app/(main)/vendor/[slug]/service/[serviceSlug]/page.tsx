"use client";

// ===============================================================
// src/app/(main)/vendor/[slug]/service/[serviceSlug]/page.tsx
//
// Service detail dynamic route — ported faithfully from
// vendor-service.html + vendor-service.js.
//
// Key differences from the product page:
// - No-image state: when service has no photo, the layout
//   shifts to centered single-column (vs two-column with image)
// - Expandable description: intro paragraph + bullet list with
//   Read More/Less toggle when image is present
// - Uses get_similar_services RPC (not get_similar_products)
// - Price label is "Starting From ₦X" not just "₦X"
// - Analytics: service_view event
// ===============================================================

import CardLink from "@/components/CardLink";
import ThumbImg from "@/components/ThumbImg";
import BadgeTip from "@/components/BadgeTip";
import FounderBadge from "@/components/FounderBadge";
import { useState, useEffect, useRef } from "react";
import AvailableAt from "@/components/AvailableAt";
import SaveItemButton from "@/components/SaveItemButton";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { getViewingCustomerId } from "@/lib/getViewingCustomerId";
import { nigeriaData } from "@/lib/nigeria-data.js";
import styles from "./vendor-service.module.css";

import { insertAnalytics } from "@/lib/analytics";
interface Service {
  available_location_ids?: number[] | null;
  id: string;
  slug: string;
  vendor_id: string;
  service_name: string;
  starting_price: number | null;
  pricing_mode?: string;
  short_description: string;
  representative_image_url: string | null;
  secondary_image_url: string | null;
  gallery_image_urls: string[] | null;
  attributes: Record<string, string> | null;
  category_id: string | null;
  vendors: {
    slug: string;
    name: string;
    whatsapp: string;
    telephone: string;
    category: string;
    subcategory: string;
    verification_status: string;
    average_rating: number;
    reviews_count: number;
    is_sponsored: boolean;
  };
}

interface RelatedService {
  slug: string;
  service_name: string;
  starting_price: number | null;
  representative_image_url: string | null;
  vendorSlug?: string;
  vendorName?: string;
  vendorVerification?: string;
  vendorRating?: number;
  vendorReviews?: number;
  sponsored?: boolean;
  vendors?: {
    name: string;
    verification_status: string;
    average_rating: number;
    reviews_count: number;
    is_sponsored: boolean;
  };
}

// Shrinks a customer's photo before upload (max 1600px wide/tall, JPEG).
// Phone photos are often 3-8 MB; without this the vendor's inbox
// loads them painfully slowly. Falls back to the original on any error.
type QuoteQuestion = {
  id: string;
  question: string;
  question_pidgin: string | null;
  answer_type: "choice" | "text" | "number" | "date";
  options: { en: string; pcm: string }[];
  placeholder: string | null;
};

async function compressPhoto(file: File): Promise<File> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob: Blob | null = await new Promise((res) => canvas.toBlob(res, "image/jpeg", 0.8));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return file;
  }
}

function SmallBadge({ status }: { status: string }) {
  if (status === "blue") return <BadgeTip kind="blue"><img src="/images/bluebadge.png" alt="Verified" className={styles.vsBadge} /></BadgeTip>;
  if (status === "gray") return <BadgeTip kind="gray"><img src="/images/graybadge.png" alt="Verified" className={styles.vsBadge} /></BadgeTip>;
  return null;
}

function ServiceCard({ service, href, fallbackSlug }: { service: RelatedService; href: string; fallbackSlug?: string }) {
  const name = service.vendors?.name || service.vendorName || "";
  const verification = service.vendors?.verification_status || service.vendorVerification || "none";
  const rating = service.vendors?.average_rating ?? service.vendorRating ?? 0;
  const reviews = service.vendors?.reviews_count ?? service.vendorReviews ?? 0;

  return (
    <CardLink className={styles.vsServiceCard} href={href}>
      {service.representative_image_url && (
        // eslint-disable-next-line @next/next/no-img-element
        <ThumbImg
          src={service.representative_image_url}
          alt={service.service_name}
          className={styles.vsCardImage}
        />
      )}
      <h3 className={styles.vsCardTitle}>{service.service_name}</h3>
      {service.starting_price && (
        <p className={styles.vsCardPrice}>
          Starting From <span>₦{Number(service.starting_price).toLocaleString()}</span>
        </p>
      )}
      <div className={styles.vsCardVendor}>
        <span>By {name}</span>
        <FounderBadge slug={service.vendorSlug || fallbackSlug} size={15} />
        <SmallBadge status={verification} />
      </div>
      <div className={styles.vsCardRating}>
        <i className="fa-solid fa-star"></i>
        <span>{Number(rating).toFixed(1)}</span>
        <small>({reviews})</small>
      </div>
    </CardLink>
  );
}

export default function VendorServicePage() {
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const vendorSlug = params.slug as string;
  const serviceSlug = params.serviceSlug as string;

  const [service, setService] = useState<Service | null>(null);
  const [activeImage, setActiveImage] = useState<string>("");
  // Request a Visit only shows for home-service categories (categories.allows_visit_request)
  const [visitAllowed, setVisitAllowed] = useState(false);
  const [moreServices, setMoreServices] = useState<RelatedService[]>([]);
  const [similarServices, setSimilarServices] = useState<RelatedService[]>([]);
  const [attributeLabels, setAttributeLabels] = useState<{ key: string; label: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [descExpanded, setDescExpanded] = useState(false);

  // Visit Request modal (2026-08 safety feature) — same pattern as
  // the vendor profile page: requires a logged-in customer identity.
  const [visitCustomer, setVisitCustomer] = useState<
    { id: string; name: string; email: string; phone: string | null } | null | undefined
  >(undefined);
  const [visitModalOpen, setVisitModalOpen] = useState(false);
  const [visitPhone, setVisitPhone] = useState("");
  const [visitLocation, setVisitLocation] = useState("");
  const [visitMessage, setVisitMessage] = useState("");
  const [submittingVisit, setSubmittingVisit] = useState(false);
  const [visitSubmitted, setVisitSubmitted] = useState(false);
  const visitParamHandled = useRef(false);

  // Request a Quote (Task U, Step 1) -- separate from Request a Visit.
  const [quoteModalOpen, setQuoteModalOpen] = useState(false);
  const [quoteSubmitted, setQuoteSubmitted] = useState(false);
  const [submittingQuote, setSubmittingQuote] = useState(false);
  const [quotePhone, setQuotePhone] = useState("");
  const [quoteEmail, setQuoteEmail] = useState("");
  const [quoteState, setQuoteState] = useState("");
  const [quoteLga, setQuoteLga] = useState("");
  const [quoteAddress, setQuoteAddress] = useState("");
  const [quoteDescription, setQuoteDescription] = useState("");
  const [quoteTimeline, setQuoteTimeline] = useState("");
  const [quoteBudget, setQuoteBudget] = useState("");
  const [quotePhotos, setQuotePhotos] = useState<{ file: File; url: string }[]>([]);
  const quoteParamHandled = useRef(false);
  // Step 2: extra questions for this service's category family (all optional)
  const [quoteQuestions, setQuoteQuestions] = useState<QuoteQuestion[]>([]);
  const [quoteExtra, setQuoteExtra] = useState<Record<string, string>>({});

  useEffect(() => {
    async function load() {
      if (!serviceSlug) return;
      setLoading(true);

      const { data, error } = await supabase
        .from("vendor_services")
        .select(`
          *,
          vendors!inner(
            slug, name, whatsapp, telephone, category, subcategory,
            verification_status, average_rating, reviews_count, is_sponsored
          )
        `)
        .eq("slug", serviceSlug)
        .eq("vendors.slug", vendorSlug)
        .eq("moderation_status", "approved")
        .single();

      if (error || !data) { setLoading(false); return; }

      setService(data);

      if (data.category_id) {
        const { data: cat } = await supabase.from("categories").select("allows_visit_request").eq("id", data.category_id).maybeSingle();
        setVisitAllowed(!!cat?.allows_visit_request);
      }

      // Main image: representative first, then secondary, then gallery
      const mainImg =
        data.representative_image_url || data.secondary_image_url || (data.gallery_image_urls || [])[0] || "";
      setActiveImage(mainImg);
      setLoading(false);

      // Spec grid labels — only fetched if this category has any
      // defined, and only rendered for keys the vendor actually filled in.
      if (data.category_id) {
        const { data: defs } = await supabase
          .from("service_attributes")
          .select("key,label")
          .eq("category_id", data.category_id)
          .order("display_order", { ascending: true });
        setAttributeLabels(defs || []);

        // Step 2: which question family does this category use?
        try {
          const { data: link } = await supabase
            .from("quote_category_families")
            .select("family_id")
            .eq("category_id", data.category_id)
            .maybeSingle();
          if (link?.family_id) {
            const { data: qs } = await supabase
              .from("quote_questions")
              .select("id, question, question_pidgin, answer_type, options, placeholder")
              .eq("family_id", link.family_id)
              .eq("active", true)
              .order("position", { ascending: true });
            setQuoteQuestions((qs as QuoteQuestion[]) || []);
          }
        } catch { /* extra questions are optional; the form works without them */ }
      }

      // Analytics
      try {
        const customerId = await getViewingCustomerId();
        await insertAnalytics({
          vendor_id: data.vendor_id,
          service_id: data.id,
          event_type: "service_view",
          customer_id: customerId,
        });
      } catch { /* non-fatal */ }

      // More services from same vendor
      const { data: more } = await supabase
        .from("vendor_services")
        .select(`slug, service_name, starting_price, representative_image_url,
          vendors(name, verification_status, average_rating, reviews_count, is_sponsored)`)
        .eq("vendor_id", data.vendor_id)
        .eq("moderation_status", "approved")
        .neq("slug", data.slug);
      // Same reshape as the product page: Supabase's untyped query
      // builder infers `vendors` as an array (it can't see this is a
      // many-to-one embed), even though PostgREST returns a single
      // object per row at runtime. Flatten into the same
      // vendorName/vendorVerification/etc. fields the "similar
      // services" query below already uses.
      setMoreServices((more || []).map((s: any) => ({
        slug: s.slug,
        service_name: s.service_name,
        starting_price: s.starting_price,
        representative_image_url: s.representative_image_url,
        vendorName: s.vendors?.name,
        vendorVerification: s.vendors?.verification_status,
        vendorRating: s.vendors?.average_rating,
        vendorReviews: s.vendors?.reviews_count,
        sponsored: s.vendors?.is_sponsored,
      })));

      // Similar services from other vendors
      // Fixed 2026-08-01: similar services are now matched on the
      // service's OWN category/subcategory (looked up server-side
      // inside the RPC from p_exclude_service_id), not the vendor's
      // overall business category — so this no longer needs to pass
      // p_target_category/p_target_subcategory at all.
      const { data: similar } = await supabase.rpc("get_similar_services", {
        p_exclude_vendor_id: data.vendor_id,
        p_exclude_service_id: data.id,
        p_limit: 12,
      });
      const simVendorIds = Array.from(new Set((similar || []).map((r: any) => r.vendor_id).filter(Boolean)));
      const simSlugs: Record<string, string> = {};
      if (simVendorIds.length) {
        const { data: vs } = await supabase.from("vendors").select("id, slug").in("id", simVendorIds);
        (vs || []).forEach((v: any) => { simSlugs[v.id] = v.slug; });
      }
      setSimilarServices((similar || []).map((s: any) => ({
        vendorSlug: simSlugs[s.vendor_id],
        slug: s.slug,
        service_name: s.service_name,
        starting_price: s.starting_price,
        representative_image_url: s.representative_image_url,
        vendorName: s.vendor_name,
        vendorVerification: s.vendor_verification_status,
        vendorRating: s.vendor_average_rating,
        vendorReviews: s.vendor_reviews_count,
        sponsored: s.vendor_is_sponsored,
      })));
    }
    load();
  }, [serviceSlug, vendorSlug]);

  // Deep-link support for "Request a Visit" (?requestVisit=1) — an
  // anonymous visitor gets sent to /customer-login first, then lands
  // back here with this param, which reopens the modal automatically.
  useEffect(() => {
    if (visitParamHandled.current) return;
    if (!service) return;
    if (searchParams.get("requestVisit") === "1") {
      visitParamHandled.current = true;
      openVisitModal();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [service]);

  async function getVisitCustomer() {
    if (visitCustomer !== undefined) return visitCustomer;
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) { setVisitCustomer(null); return null; }
    const { data: customer } = await supabase
      .from("customers")
      .select("id, name, email, phone")
      .eq("auth_user_id", session.user.id)
      .maybeSingle();
    const result = customer || null;
    setVisitCustomer(result);
    return result;
  }

  async function openVisitModal() {
    const customer = await getVisitCustomer();
    if (!customer) {
      router.push(`/customer-login?next=${encodeURIComponent(`/vendor/${vendorSlug}/service/${serviceSlug}?requestVisit=1`)}`);
      return;
    }
    setVisitPhone(customer.phone || "");
    setVisitLocation("");
    setVisitMessage("");
    setVisitSubmitted(false);
    setVisitModalOpen(true);
  }

  async function handleSubmitVisit() {
    if (!service) return;
    const customer = await getVisitCustomer();
    if (!customer) return;
    if (!visitPhone.trim()) { alert("Please add a phone number so the vendor can confirm it's really you."); return; }
    if (!visitLocation.trim()) { alert("Please add the location or address for the visit."); return; }

    setSubmittingVisit(true);

    if (visitPhone.trim() !== (customer.phone || "")) {
      await supabase.from("customers").update({ phone: visitPhone.trim() }).eq("id", customer.id);
      setVisitCustomer({ ...customer, phone: visitPhone.trim() });
    }

    const { data: created, error } = await supabase.from("visit_requests").insert({
      vendor_id: service.vendor_id,
      customer_id: customer.id,
      customer_name: customer.name || "",
      customer_phone: visitPhone.trim(),
      customer_email: customer.email || null,
      location_note: visitLocation.trim(),
      message: visitMessage.trim() || null,
    }).select("id").single();

    if (error) {
      setSubmittingVisit(false);
      console.error(error);
      alert("Unable to send the visit request. Please try again.");
      return;
    }

    // 2026-08 fix, per Cyril: keep the loading state on through the
    // whole operation (including the email notify call), not just the
    // database insert — otherwise the button looks idle/stuck for a
    // moment before the success screen suddenly appears.
    try {
      await supabase.functions.invoke("notify-visit-request", { body: { visit_request_id: created?.id } });
    } catch { /* non-fatal */ }

    setSubmittingVisit(false);
    setVisitSubmitted(true);
  }

  // Deep-link support for "Request a Quote" (?requestQuote=1), same idea as the visit one.
  useEffect(() => {
    if (quoteParamHandled.current) return;
    if (!service) return;
    if (searchParams.get("requestQuote") === "1") {
      quoteParamHandled.current = true;
      openQuoteModal();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [service]);

  async function openQuoteModal() {
    const customer = await getVisitCustomer();
    if (!customer) {
      router.push(`/customer-login?next=${encodeURIComponent(`/vendor/${vendorSlug}/service/${serviceSlug}?requestQuote=1`)}`);
      return;
    }
    setQuotePhone(customer.phone || "");
    setQuoteEmail(customer.email || "");
    setQuoteState("");
    setQuoteLga("");
    setQuoteAddress("");
    setQuoteDescription("");
    setQuoteTimeline("");
    setQuoteBudget("");
    quotePhotos.forEach(p => URL.revokeObjectURL(p.url));
    setQuotePhotos([]);
    setQuoteSubmitted(false);
    setQuoteModalOpen(true);
  }

  function addQuotePhotos(files: FileList | null) {
    if (!files) return;
    const next = [...quotePhotos];
    for (const file of Array.from(files)) {
      if (next.length >= 4) break;
      if (!file.type.startsWith("image/")) { alert(`"${file.name}" is not a picture.`); continue; }
      if (file.size > 5 * 1024 * 1024) { alert(`"${file.name}" is larger than 5 MB. Please choose a smaller picture.`); continue; }
      next.push({ file, url: URL.createObjectURL(file) });
    }
    setQuotePhotos(next);
  }

  function removeQuotePhoto(index: number) {
    const target = quotePhotos[index];
    if (target) URL.revokeObjectURL(target.url);
    setQuotePhotos(quotePhotos.filter((_, i) => i !== index));
  }

  async function handleSubmitQuote() {
    if (!service) return;
    const customer = await getVisitCustomer();
    if (!customer) return;
    if (!quotePhone.trim()) { alert("Please add your phone number."); return; }
    if (!/^\S+@\S+\.\S+$/.test(quoteEmail.trim())) { alert("Please enter a valid email address."); return; }
    if (!quoteState) { alert("Please choose the state where the job is."); return; }
    if (!quoteLga) { alert("Please choose the local government area (LGA) where the job is."); return; }
    if (quoteDescription.trim().length < 20) { alert("Please describe what you need in at least 20 characters, so the vendor can price it properly."); return; }
    if (!quoteTimeline) { alert("Please tell the vendor when you need this done."); return; }

    setSubmittingQuote(true);

    if (quotePhone.trim() !== (customer.phone || "")) {
      await supabase.from("customers").update({ phone: quotePhone.trim() }).eq("id", customer.id);
      setVisitCustomer({ ...customer, phone: quotePhone.trim() });
    }

    // Upload photos (private storage folder, one sub-folder per customer)
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) { setSubmittingQuote(false); alert("Your session expired. Please log in again."); return; }
    const photoPaths: string[] = [];
    for (const item of quotePhotos) {
      const file = await compressPhoto(item.file);
      const ext = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
      const path = `${session.user.id}/${crypto.randomUUID()}.${ext}`;
      const { error: upErr } = await supabase.storage.from("quote-photos").upload(path, file, { contentType: file.type });
      if (upErr) {
        console.error(upErr);
        setSubmittingQuote(false);
        alert("One of the pictures could not be uploaded. Please try again.");
        return;
      }
      photoPaths.push(path);
    }

    const extraAnswers = quoteQuestions
      .filter(q => (quoteExtra[q.id] || "").trim() !== "")
      .map(q => ({
        question_id: q.id,
        question: q.question,
        // dates are saved in a friendly form, e.g. "15 Dec 2026"
        answer: q.answer_type === "date"
          ? new Date(`${quoteExtra[q.id].trim()}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })
          : quoteExtra[q.id].trim(),
      }));

    const { data: created, error } = await supabase.from("quote_requests").insert({
      vendor_id: service.vendor_id,
      customer_id: customer.id,
      service_id: service.id,
      service_name: service.service_name,
      customer_name: customer.name || "",
      customer_phone: quotePhone.trim(),
      customer_email: quoteEmail.trim(),
      state: quoteState,
      lga: quoteLga,
      location_note: quoteAddress.trim() || null,
      description: quoteDescription.trim(),
      timeline: quoteTimeline,
      budget_range: quoteBudget || null,
      photo_urls: photoPaths,
      extra_answers: extraAnswers,
    }).select("id").single();

    if (error) {
      setSubmittingQuote(false);
      console.error(error);
      alert("Unable to send the quote request. Please try again.");
      return;
    }

    try {
      await supabase.functions.invoke("notify-quote-request", { body: { quote_request_id: created?.id } });
    } catch { /* non-fatal */ }

    setSubmittingQuote(false);
    setQuoteSubmitted(true);
  }

  // Fires on WhatsApp/Call tap — production never logged these at
  // all (plain links, no handler). Fire-and-forget, doesn't block the
  // actual wa.me/tel: navigation.
  async function logContactClick(eventType: "whatsapp_click" | "phone_click") {
    if (!service) return;
    try {
      const customerId = await getViewingCustomerId();
      await insertAnalytics({
        vendor_id: service.vendor_id,
        service_id: service.id,
        event_type: eventType,
        customer_id: customerId,
      });
    } catch { /* non-fatal */ }
  }

  async function handleShare() {
    const shareData = {
      title: service?.service_name || "",
      text: `Check out ${service?.service_name} on Spotlight Directories.`,
      url: window.location.href,
    };
    if (navigator.share) {
      try { await navigator.share(shareData); } catch { /* cancelled */ }
    } else {
      await navigator.clipboard.writeText(window.location.href);
      alert("Service link copied to clipboard.");
    }
  }

  if (loading) {
    return (
      <div style={{ padding: 48, textAlign: "center", color: "var(--color-text-muted)" }}>
        Loading service...
      </div>
    );
  }

  if (!service) {
    return (
      <div style={{ padding: 48, textAlign: "center", color: "var(--color-text-muted)" }}>
        Service not found.
      </div>
    );
  }

  const vendor = service.vendors;

  // All images in display order: representative first (if present),
  // then secondary, then the 2 gallery slots. Whichever lands first
  // becomes the main image; the rest become swappable thumbnails —
  // same convention as the product detail page's thumbnail row.
  const allImages = [service.representative_image_url, service.secondary_image_url, ...(service.gallery_image_urls || [])].filter(
    Boolean
  ) as string[];
  const hasImage = allImages.length > 0;
  const thumbnails = Array.from(new Set(allImages)); // every image, so the main one can always be picked again

  // Spec grid — label/value pairs for whichever attributes this
  // service's category has defined AND the vendor actually filled in.
  const specEntries = attributeLabels
    .map((def) => ({ label: def.label, value: service.attributes?.[def.key] || "" }))
    .filter((entry) => entry.value);

  // Description: first line is intro, rest are bullet points
  const rawDesc = service.short_description || "";
  const descLines = rawDesc.split("\n").map(l => l.trim()).filter(Boolean);
  const intro = descLines[0] || "";
  const bullets = descLines.slice(1);
  const showToggle = hasImage && bullets.length > 2;
  const visibleBullets = hasImage && !descExpanded ? bullets.slice(0, 2) : bullets;

  return (
    <div className={styles.vsPage}>

      {/* BACK TO VENDOR PROFILE */}
      <button
        type="button"
        className={styles.vsVendorLink}
        onClick={() => router.push(`/vendor/${vendorSlug}`)}
      >
        <i className="fa-solid fa-store"></i>
        View Vendor Profile
      </button>

      {/* MAIN CARD */}
      <div className={`${styles.vsContainer} ${!hasImage ? styles.vsContainerNoImage : ""}`}>

        {/* MEDIA */}
        {hasImage && (
          <div className={styles.vsMedia}>
            <div className={styles.vsImageWrap}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={activeImage}
                alt={service.service_name}
                className={styles.vsMainImage}
              />
            </div>
            {thumbnails.length > 1 && (
              <div className={styles.vsThumbnails}>
                {thumbnails.map((src, i) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    key={i}
                    src={src}
                    alt={`Service image ${i + 2}`}
                    className={`${styles.vsThumbnail} ${activeImage === src ? styles.vsThumbnailActive : ""}`}
                    onClick={() => setActiveImage(src)}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {/* INFO */}
        <div className={styles.vsInfo}>
          <h1>{service.service_name}</h1>
          <AvailableAt vendorId={service.vendor_id} ids={service.available_location_ids} />

          {service.pricing_mode === "quote" && (
            <p className={styles.vsPrice}>
              <span>Contact for a quote</span>
            </p>
          )}
          {service.pricing_mode !== "quote" && service.starting_price && (
            <p className={styles.vsPrice}>
              Starting From <span>₦{Number(service.starting_price).toLocaleString("en-NG", {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}</span>
            </p>
          )}

          {/* VENDOR META */}
          <SaveItemButton kind="service" itemId={service.id} />

          <div className={styles.vsVendorMeta}>
            <div className={styles.vsVendorRow}>
              <Link href={`/vendor/${vendorSlug}`} className={styles.vsVendorNameLink}>By {vendor?.name || ""}<i className="fa-solid fa-chevron-right"></i></Link>
              <FounderBadge slug={vendorSlug} size={15} />
              <SmallBadge status={vendor?.verification_status || "none"} />
            </div>
            <div className={styles.vsRatingRow}>
              <i className="fa-solid fa-star"></i>
              <span>{Number(vendor?.average_rating || 0).toFixed(1)}</span>
              <small>({vendor?.reviews_count || 0})</small>
            </div>
            {vendor?.is_sponsored && (
              <p className={styles.vsSponsored}>Sponsored</p>
            )}
          </div>

          {/* SPECIFICATIONS — Jiji-style two-column spec grid, mirrors
              the product detail page. Only shows for categories with
              defined spec fields and only the ones the vendor filled in. */}
          {specEntries.length > 0 && (
            <div className={styles.vsSpecGrid}>
              {specEntries.map((entry) => (
                <div className={styles.vsSpecItem} key={entry.label}>
                  <div className={styles.vsSpecValue}>{entry.value}</div>
                  <div className={styles.vsSpecLabel}>{entry.label}</div>
                </div>
              ))}
            </div>
          )}

          {/* DESCRIPTION */}
          {rawDesc && (
            <div className={styles.vsDescription}>
              {intro && <p>{intro}</p>}
              {visibleBullets.length > 0 && (
                <ul>
                  {visibleBullets.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
              )}
              {showToggle && (
                <button
                  type="button"
                  className={styles.vsReadMoreBtn}
                  onClick={() => setDescExpanded(e => !e)}
                >
                  {descExpanded ? "Read Less" : "Read More"}
                </button>
              )}
            </div>
          )}

          {/* ACTIONS */}
          <div className={`${styles.vsActions} ${hasImage ? styles.vsActionsCompact : ""}`}>
            {vendor?.whatsapp ? (
              <a
                href={`https://wa.me/${vendor.whatsapp}`}
                className={`${styles.vsActionBtn} ${styles.vsWhatsappBtn}`}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => logContactClick("whatsapp_click")}
              >
                <i className="fab fa-whatsapp"></i>
                Chat Vendor
              </a>
            ) : <span />}

            {(vendor?.telephone || vendor?.whatsapp) ? (
              <a
                href={`tel:${vendor?.telephone || vendor?.whatsapp}`}
                className={`${styles.vsActionBtn} ${styles.vsCallBtn}`}
                onClick={() => logContactClick("phone_click")}
              >
                <i className="fas fa-phone"></i>
                Call Vendor
              </a>
            ) : <span />}

            <button
              type="button"
              className={`${styles.vsActionBtn} ${styles.vsShareBtn}`}
              onClick={handleShare}
            >
              <i className="fas fa-share-nodes"></i>
              Share Service
            </button>

            {visitAllowed && (
              <button
                type="button"
                className={`${styles.vsActionBtn} ${styles.vsVisitBtn}`}
                onClick={openVisitModal}
              >
                <i className="fa-solid fa-shield-heart"></i>
                Request a Visit
              </button>
            )}

            <button
              type="button"
              className={`${styles.vsActionBtn} ${styles.vsQuoteBtn}`}
              onClick={openQuoteModal}
            >
              <i className="fa-solid fa-file-invoice-dollar"></i>
              Request a Quote
            </button>
          </div>
        </div>
      </div>

      {/* MORE SERVICES FROM THIS VENDOR */}
      {moreServices.length > 0 && (
        <section className={styles.vsMoreSection}>
          <h2>More Services From This Vendor</h2>
          <div className={styles.vsCardGrid}>
            {moreServices.map(s => (
              <ServiceCard
                key={s.slug}
                service={s}
                fallbackSlug={vendorSlug}
                href={`/vendor/${vendorSlug}/service/${s.slug}`}
              />
            ))}
          </div>
        </section>
      )}

      {/* SIMILAR SERVICES FROM OTHER VENDORS */}
      {similarServices.length > 0 && (
        <section className={styles.vsSimilarSection}>
          <h2>Similar Services From Other Vendors</h2>
          <div className={styles.vsCardGrid}>
            {similarServices.map(s => (
              <ServiceCard
                key={s.slug + (s.vendorSlug || "")}
                service={s}
                fallbackSlug={vendorSlug}
                href={`/vendor/${s.vendorSlug || vendorSlug}/service/${s.slug}`}
              />
            ))}
          </div>
        </section>
      )}

      {/* VISIT REQUEST MODAL — 2026-08 safety feature */}
      {visitModalOpen && (
        <div className={styles.vsModalOverlay} onClick={e => { if (e.target === e.currentTarget) setVisitModalOpen(false); }}>
          <div className={styles.vsModal}>
            {visitSubmitted ? (
              <>
                <h3 className={styles.vsModalTitle}>Request Sent</h3>
                <p className={styles.vsVisitSubmittedText}>
                  <i className="fa-solid fa-circle-check"></i>{" "}
                  {vendor?.name || "The vendor"} will confirm your name and phone number before coming. You can
                  expect a call or WhatsApp message to arrange the visit.
                </p>
                <div className={styles.vsModalActions}>
                  <button type="button" className={styles.vsModalSubmitBtn} onClick={() => setVisitModalOpen(false)}>Done</button>
                </div>
              </>
            ) : (
              <>
                <h3 className={styles.vsModalTitle}>Request a Visit</h3>
                <p className={styles.vsVisitModalIntro}>
                  <i className="fa-solid fa-shield-heart"></i>{" "}
                  For your safety and the vendor&apos;s, {vendor?.name || "this vendor"} will confirm your name
                  and phone number here on Spotlight before travelling to your location.
                </p>
                <label className={styles.vsVisitLabel}>Your name</label>
                <input className={styles.vsModalInput} value={visitCustomer?.name || ""} readOnly />
                <label className={styles.vsVisitLabel}>Your phone number</label>
                <input
                  className={styles.vsModalInput}
                  type="tel"
                  placeholder="+2348021234567"
                  value={visitPhone}
                  onChange={e => setVisitPhone(e.target.value)}
                />
                <label className={styles.vsVisitLabel}>Location / address for the visit</label>
                <input
                  className={styles.vsModalInput}
                  placeholder="e.g. Off Admiralty Way, Lekki Phase 1"
                  value={visitLocation}
                  onChange={e => setVisitLocation(e.target.value)}
                />
                <label className={styles.vsVisitLabel}>What do you need? (optional)</label>
                <textarea
                  className={styles.vsModalTextarea}
                  placeholder="Briefly describe the job..."
                  value={visitMessage}
                  onChange={e => setVisitMessage(e.target.value)}
                />
                <div className={styles.vsModalActions}>
                  <button type="button" className={styles.vsModalCancelBtn} onClick={() => setVisitModalOpen(false)}>Cancel</button>
                  <button type="button" className={styles.vsModalSubmitBtn} onClick={handleSubmitVisit} disabled={submittingVisit}>
                    {submittingVisit ? "Sending..." : "Send Visit Request"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* REQUEST A QUOTE MODAL (Task U, Step 1) */}
      {quoteModalOpen && (
        <div className={styles.vsModalOverlay} onClick={e => { if (e.target === e.currentTarget) setQuoteModalOpen(false); }}>
          <div className={`${styles.vsModal} ${styles.vsModalScroll}`}>
            {quoteSubmitted ? (
              <>
                <h3 className={styles.vsModalTitle}>Quote Request Sent</h3>
                <p className={styles.vsVisitSubmittedText}>
                  <i className="fa-solid fa-circle-check"></i>{" "}
                  {vendor?.name || "The vendor"} will contact you with a quote. You can follow this request
                  under My Quote Requests in your account. Sending it does not commit you to anything.
                </p>
                <div className={styles.vsModalActions}>
                  <button type="button" className={styles.vsModalSubmitBtn} onClick={() => setQuoteModalOpen(false)}>Done</button>
                </div>
              </>
            ) : (
              <>
                <h3 className={styles.vsModalTitle}>Request a Quote</h3>
                <p className={styles.vsVisitModalIntro}>
                  <i className="fa-solid fa-file-invoice-dollar"></i>{" "}
                  Tell {vendor?.name || "the vendor"} what you need for &ldquo;{service.service_name}&rdquo; and they
                  will contact you with a quote. Sending this does not commit you to anything.
                </p>
                <label className={styles.vsVisitLabel}>Your name</label>
                <input className={styles.vsModalInput} value={visitCustomer?.name || ""} readOnly />
                <label className={styles.vsVisitLabel}>Your phone number</label>
                <input className={styles.vsModalInput} type="tel" placeholder="+2348021234567" value={quotePhone} onChange={e => setQuotePhone(e.target.value)} />
                <label className={styles.vsVisitLabel}>Your email address</label>
                <input className={styles.vsModalInput} type="email" placeholder="you@example.com" value={quoteEmail} onChange={e => setQuoteEmail(e.target.value)} />
                <label className={styles.vsVisitLabel}>State where the job is</label>
                <select className={styles.vsModalInput} value={quoteState} onChange={e => { setQuoteState(e.target.value); setQuoteLga(""); }}>
                  <option value="">Select state</option>
                  {Object.keys(nigeriaData as Record<string, string[]>).map(st => <option key={st} value={st}>{st}</option>)}
                </select>
                <label className={styles.vsVisitLabel}>Local government area (LGA)</label>
                <select className={styles.vsModalInput} value={quoteLga} onChange={e => setQuoteLga(e.target.value)} disabled={!quoteState}>
                  <option value="">{quoteState ? "Select LGA" : "Choose a state first"}</option>
                  {((nigeriaData as Record<string, string[]>)[quoteState] || []).map(l => <option key={l} value={l}>{l}</option>)}
                </select>
                <label className={styles.vsVisitLabel}>Address or landmark (optional)</label>
                <input className={styles.vsModalInput} placeholder="e.g. Off Admiralty Way, Lekki Phase 1" value={quoteAddress} onChange={e => setQuoteAddress(e.target.value)} />
                <label className={styles.vsVisitLabel}>Describe what you need</label>
                <textarea className={styles.vsModalTextarea} placeholder="Describe the job in detail so the vendor can price it properly (at least 20 characters)..." value={quoteDescription} onChange={e => setQuoteDescription(e.target.value)} />
                <label className={styles.vsVisitLabel}>When do you need it?</label>
                <select className={styles.vsModalInput} value={quoteTimeline} onChange={e => setQuoteTimeline(e.target.value)}>
                  <option value="">Select</option>
                  <option value="asap">As soon as possible</option>
                  <option value="within_1_week">Within 1 week</option>
                  <option value="within_1_month">Within 1 month</option>
                  <option value="just_planning">Just planning</option>
                </select>
                <label className={styles.vsVisitLabel}>Budget range (optional)</label>
                <select className={styles.vsModalInput} value={quoteBudget} onChange={e => setQuoteBudget(e.target.value)}>
                  <option value="">Prefer not to say</option>
                  <option value="Under ₦50,000">Under ₦50,000</option>
                  <option value="₦50,000 – ₦200,000">₦50,000 – ₦200,000</option>
                  <option value="₦200,000 – ₦500,000">₦200,000 – ₦500,000</option>
                  <option value="₦500,000 – ₦1,000,000">₦500,000 – ₦1,000,000</option>
                  <option value="Above ₦1,000,000">Above ₦1,000,000</option>
                </select>
                {quoteQuestions.length > 0 && (
                  <>
                    <p className={styles.vsVisitModalIntro} style={{ marginTop: 14 }}>
                      A few more questions help the vendor quote faster (all optional).
                      <br /><span style={{ opacity: 0.75 }}>Some small questions to help the vendor quote quick (you fit skip any).</span>
                    </p>
                    {quoteQuestions.map(q => (
                      <div key={q.id}>
                        <label className={styles.vsVisitLabel}>
                          {q.question}
                          {q.question_pidgin && <span style={{ display: "block", fontWeight: 400, opacity: 0.7, fontSize: "0.85em" }}>{q.question_pidgin}</span>}
                        </label>
                        {q.answer_type === "choice" && (
                          <select className={styles.vsModalInput} value={quoteExtra[q.id] || ""} onChange={e => setQuoteExtra({ ...quoteExtra, [q.id]: e.target.value })}>
                            <option value="">Select / Choose one</option>
                            {q.options.map(o => <option key={o.en} value={o.en}>{o.pcm && o.pcm !== o.en ? `${o.en} — ${o.pcm}` : o.en}</option>)}
                          </select>
                        )}
                        {q.answer_type === "text" && (
                          <input className={styles.vsModalInput} placeholder={q.placeholder || ""} maxLength={300} value={quoteExtra[q.id] || ""} onChange={e => setQuoteExtra({ ...quoteExtra, [q.id]: e.target.value })} />
                        )}
                        {q.answer_type === "number" && (
                          <input className={styles.vsModalInput} type="number" min="0" inputMode="numeric" value={quoteExtra[q.id] || ""} onChange={e => setQuoteExtra({ ...quoteExtra, [q.id]: e.target.value })} />
                        )}
                        {q.answer_type === "date" && (
                          <input
                            className={styles.vsModalInput}
                            type="date"
                            style={{ colorScheme: "dark", cursor: "pointer" }}
                            min={new Date().toISOString().slice(0, 10)}
                            value={quoteExtra[q.id] || ""}
                            onClick={e => { try { (e.currentTarget as HTMLInputElement).showPicker?.(); } catch { /* browser without showPicker */ } }}
                            onChange={e => setQuoteExtra({ ...quoteExtra, [q.id]: e.target.value })}
                          />
                        )}
                      </div>
                    ))}
                  </>
                )}
                <label className={styles.vsVisitLabel}>Photos of the job (optional, up to 4)</label>
                <div className={styles.vsQuotePhotoGrid}>
                  {quotePhotos.map((p, i) => (
                    <div key={p.url} className={styles.vsQuotePhotoSlot}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={p.url} alt={`Job photo ${i + 1}`} />
                      <button type="button" className={styles.vsQuotePhotoRemove} onClick={() => removeQuotePhoto(i)} aria-label="Remove photo">&times;</button>
                    </div>
                  ))}
                  {quotePhotos.length < 4 && (
                    <label className={`${styles.vsQuotePhotoSlot} ${styles.vsQuotePhotoAdd}`}>
                      <i className="fa-solid fa-camera"></i>
                      <span>Add photo</span>
                      <input type="file" accept="image/*" multiple hidden onChange={e => { addQuotePhotos(e.target.files); e.target.value = ""; }} />
                    </label>
                  )}
                </div>
                <div className={styles.vsModalActions}>
                  <button type="button" className={styles.vsModalCancelBtn} onClick={() => setQuoteModalOpen(false)}>Cancel</button>
                  <button type="button" className={styles.vsModalSubmitBtn} onClick={handleSubmitQuote} disabled={submittingQuote}>
                    {submittingQuote ? "Sending..." : "Send Quote Request"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
