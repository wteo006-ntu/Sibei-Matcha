// =====================================================================
//  NEWS PAGE: edit this file to change the drink of the month and news.
//  It is used by news.html AND index.html (the special also joins the menu).
//  After editing, upload this file to GitHub.
//
//  Dates are "year-month-day", e.g. "2026-12-31". The item shows from the
//  "from" date until the end of the "until" date, then hides by itself.
//  Leave a date out to have no start or no end.
// =====================================================================

// Drink of the month.
//   layers : drink colours from TOP to BOTTOM, used for the drawing until there is a photo
//   image  : the photo (3:2, about 1200 x 800), put in the "images" folder with this exact name
//   IMPORTANT: also add the drink's name and price (in cents) to PRICES in stripe-worker/worker.js,
//   otherwise customers can't pay for it online.
const SPECIALS = [
  {
    name: "Gula Melaka Matcha",
    price: 7.80,
    desc: "Matcha and cold milk over dark gula melaka syrup. Sweet, smoky and very local.",
    layers: ["#6f9a3e", "#f4efe2", "#8a4f24"],
    image: "images/gula-melaka-matcha.jpg",
    from: "2026-12-01",
    until: "2026-12-31",
  },
];

// News items, newest first. 3 or 4 is plenty.
//   link / button : optional button, e.g. link: "contact.html", button: "Contact us"
//   from / until  : optional, same as above
const NEWS = [
  {
    date: "2026-12-15",
    title: "Bundles are here",
    text: "Share a Sibei Duo for $12.50, or mix and match your favourites: any 4 drinks for $25, or any 10 for the office at $62.",
    link: "index.html?show=Bundles",
    button: "See the bundles",
  },
];

// ---------------- no need to change anything below ----------------
function isLive(item) {
  const d = new Date(), two = n => String(n).padStart(2, "0");
  const today = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  return (!item.from || item.from <= today) && (!item.until || today <= item.until);
}
