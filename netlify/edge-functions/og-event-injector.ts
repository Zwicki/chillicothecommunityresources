import type { Config, Context } from "@netlify/edge-functions";

// Known event directory metadata
const EVENTS: Record<string, {
  title: string;
  date?: string;
  time?: string;
  location?: string;
  description: string;
  image: string;
}> = {
  "evt-lighthouse-mens-meeting": {
    title: "The Light House Men's Meeting Group",
    date: "Every Monday",
    time: "5:00 PM - 6:00 PM",
    location: "The Light House, 291 S Paint St, Chillicothe, OH 45601",
    description: "Weekly SMART Recovery Men's Meeting focused on hope, support, and recovery. AA & NA welcome. All men welcome! Recovery is stronger together.",
    image: "/images/events/lighthouse-mens-meeting.png"
  },
  "evt-1793894107659": {
    title: "Healing Through Art Show",
    date: "Nov 5",
    time: "5:00 PM - 7:00 PM",
    location: "4449 OH-159, Chillicothe, OH 45601",
    description: "The SPVMHC Fall Art Show: Healing Through Art. Celebrating community expression, creativity, and recovery.",
    image: "/images/events/healing-art.png"
  },
  "evt-1793894021351": {
    title: "PCMP Teen Gather & Give Service Day",
    date: "Nov 8",
    time: "1:00 PM",
    location: "Paper City Coffee & Community Resource Center, Chillicothe",
    description: "Teens and mentors cooking a full meal for 70 people and serving dinner at the Community Resource Center.",
    image: "/images/events/pcmp-gather-give.png"
  },
  "evt-1793893650032": {
    title: "Free Grief Support Group",
    date: "Saturday, Nov 14",
    time: "11:00 AM - 1:00 PM",
    location: "Serenity Wellness Center, 637 Central Center, Chillicothe, OH 45601",
    description: "Free grief support group facilitated by Michelle Gilmore and Rick Fannin in loving remembrance of Jody Wilson.",
    image: "/images/events/grief-support.png"
  },
  "evt-1793892891760": {
    title: "Free Grief Support Group",
    date: "Saturday, Nov 7",
    time: "11:00 AM - 1:00 PM",
    location: "Serenity Wellness Center, 637 Central Center, Chillicothe, OH 45601",
    description: "Free grief support group facilitated by Michelle Gilmore and Rick Fannin in loving remembrance of Jody Wilson.",
    image: "/images/events/grief-support.png"
  },
  "evt-1793893583326": {
    title: "Free Clothing, Food, and Hygiene!",
    date: "Nov 5",
    time: "10:00 AM - 2:00 PM",
    location: "63 E. Water Street, Chillicothe, OH 45601",
    description: "Free clothing, pantry food items, and hygiene care packages for individuals and families in need.",
    image: "/images/events/free-clothing-food.png"
  },
  "evt-1793892644195": {
    title: "Thanksgiving Community Free Meal",
    date: "Sunday, Nov 15",
    time: "12:00 PM - 1:00 PM",
    location: "17264 High St, Clarksburg, OH 43115",
    description: "Free full Thanksgiving dinner (turkey, noodles, mashed potatoes, sides, pumpkin pie). Eat in or carryout!",
    image: "/images/events/thanksgiving-meal.png"
  },
  "evt-1793892331314": {
    title: "Autism & Special Needs Parent Support Group",
    date: "Nov 19",
    time: "6:00 PM - 7:30 PM",
    location: "147 North Bridge Street, Chillicothe, OH 45601",
    description: "A welcoming parent-to-parent support group sharing guidance, resources, and community for special needs families.",
    image: "/images/events/autism-support.png"
  },
  "evt-1793892039986": {
    title: "Comfort For A Cause - Free Furnace Safety Inspections",
    date: "November & December",
    location: "Chillicothe Comfort Heating & Air, Chillicothe, OH",
    description: "Free furnace safety inspections volunteered for seniors, veterans, and families in need throughout Chillicothe.",
    image: "/images/events/comfort-cause.png"
  },
  "evt-1": {
    title: "Ross County Fresh Produce & Food Distribution",
    date: "Nov 12",
    time: "10:00 AM - 12:30 PM",
    location: "Carver Community Center, 165 W 4th St, Chillicothe, OH",
    description: "Free fresh produce distribution open to all Ross County residents. Drive-thru and walk-in.",
    image: "/images/events/og-default.png"
  },
  "evt-3": {
    title: "Free Community Health & Dental Walk-In Clinic",
    date: "Dec 5",
    time: "9:00 AM - 2:00 PM",
    location: "Hope Clinic of Ross County, 610 Douglas Ave, Chillicothe, OH",
    description: "Walk-in medical exams, dental evaluations, blood pressure checks, and free prescription assistance consultations.",
    image: "/images/events/og-default.png"
  },
  "evt-4": {
    title: "Winter Warmth Coat & Clothing Giveaway",
    date: "Dec 12",
    time: "10:00 AM - 2:00 PM",
    location: "The Salvation Army, 171 E 4th St, Chillicothe, OH",
    description: "Annual winter distribution of warm coats, hats, gloves, and blankets for children and adults.",
    image: "/images/events/og-default.png"
  }
};

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export default async (request: Request, context: Context) => {
  const url = new URL(request.url);
  const eventId = url.searchParams.get("event");
  if (!eventId) return; // Non-event requests bypass edge function completely

  const event = EVENTS[eventId];
  const rawTitle = event?.title || url.searchParams.get("title");
  if (!event && !rawTitle) return;

  const title = event?.title || rawTitle || "Community Event Announcement";
  const dateStr = event?.date || url.searchParams.get("date") || "";
  const timeStr = event?.time || url.searchParams.get("time") || "";
  const locStr = event?.location || url.searchParams.get("loc") || "";
  const baseDesc = event?.description || url.searchParams.get("desc") || "Community announcement on the Chillicothe & Ross County Community Resources Directory.";

  // Format detailed description with date, time, and venue
  const detailParts: string[] = [];
  if (dateStr || timeStr) detailParts.push(`📅 ${[dateStr, timeStr].filter(Boolean).join(" • ")}`);
  if (locStr) detailParts.push(`📍 ${locStr}`);
  detailParts.push(baseDesc);
  const fullDescription = detailParts.join(" | ");

  // Resolve absolute image URL (Facebook requires raster formats: PNG, JPG, or WebP)
  let imagePath = event?.image || url.searchParams.get("img") || "/images/events/og-default.png";
  if (imagePath.endsWith('.svg')) {
    imagePath = imagePath.replace('.svg', '.png');
  }
  const host = url.host || "chillicothecommunityresources.com";
  const protocol = url.protocol === "http:" ? "http:" : "https:";
  const imageUrl = imagePath.startsWith("http")
    ? imagePath
    : `${protocol}//${host}${imagePath}${imagePath.includes("?") ? "&" : "?"}v=2`;
  const canonicalUrl = `${protocol}//${host}/?event=${encodeURIComponent(eventId)}`;

  // Fetch the origin HTML
  const response = await context.next();
  let html = await response.text();

  // Replace or inject Open Graph tags
  const ogTags = `
    <!-- Dynamic Open Graph tags injected by Netlify Edge for Facebook -->
    <meta property="og:type" content="article" />
    <meta property="og:site_name" content="Chillicothe Community Resources" />
    <meta property="og:title" content="${escapeHtml(title)}" />
    <meta property="og:description" content="${escapeHtml(fullDescription)}" />
    <meta property="og:image" content="${escapeHtml(imageUrl)}" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="${escapeHtml(title)}" />
    <meta property="og:url" content="${escapeHtml(canonicalUrl)}" />

    <!-- Twitter Card -->
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeHtml(title)}" />
    <meta name="twitter:description" content="${escapeHtml(fullDescription)}" />
    <meta name="twitter:image" content="${escapeHtml(imageUrl)}" />
  `;

  // Remove existing static OG tags so Facebook sees the event-specific tags
  html = html.replace(/<meta property="og:[^>]*>/gi, '');
  html = html.replace(/<meta name="twitter:[^>]*>/gi, '');
  html = html.replace(/<title>.*?<\/title>/i, `<title>${escapeHtml(title)} | Chillicothe Community Resources</title>`);
  html = html.replace('</head>', `${ogTags}\n  </head>`);

  return new Response(html, {
    status: response.status,
    headers: {
      ...Object.fromEntries(response.headers),
      "content-type": "text/html; charset=UTF-8",
      "cache-control": "public, max-age=0, must-revalidate",
    }
  });
};

export const config: Config = {
  path: "/",
  excludedPath: ["/assets/*", "/images/*", "/favicon.*", "*.png", "*.jpg", "*.svg", "*.css", "*.js", "*.json", "*.ico"]
};
