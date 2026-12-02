import { CollectionRecord, CuratedOwnerSettings, CuratedRecipeRecord } from '../services/curated-collections.service.js';

function esc(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderPublicCuratedRecipeHtml(params: {
  curated: CuratedRecipeRecord;
  collections: CollectionRecord[];
  branding: CuratedOwnerSettings;
  canonicalUrl: string;
}): string {
  const { curated, collections, branding, canonicalUrl } = params;
  const r = curated.recipePayload || {};
  const title = r.title || 'מתכון נבחר';
  const desc = r.description || `${title} — מתכון מומלץ מתוך ${branding.ownerLogoText}`;
  const ogImage = curated.coverImage || r.imageUrl || 'https://images.unsplash.com/photo-1498837167922-ddd27525d352?w=1200&auto=format&fit=crop';
  const ingredients: any[] = Array.isArray(r.ingredients) ? r.ingredients : [];
  const instructions: any[] = Array.isArray(r.instructions) ? r.instructions : [];
  const openAppUrl = `/app?curatedRecipe=${encodeURIComponent(curated.slug)}`;

  return `<!DOCTYPE html>
<html lang="he" dir="rtl">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${esc(title)} | ${esc(branding.ownerLogoText)}</title>
  <meta name="description" content="${esc(desc)}">
  <meta property="og:type" content="article">
  <meta property="og:title" content="${esc(title)} — ${esc(branding.ownerLogoText)}">
  <meta property="og:description" content="${esc(desc)}">
  <meta property="og:image" content="${esc(ogImage)}">
  <meta property="og:url" content="${esc(canonicalUrl)}">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Frank+Ruhl+Libre:wght@700&family=Heebo:wght@400;500;700&display=swap" rel="stylesheet">
  <style>
    :root {
      --bg: #F5EFE6;
      --surface: #FCFAF6;
      --surface-card: #FCFAF6;
      --line: #D8C4AE;
      --border: #D8C4AE;
      --text: #332C29;
      --text-2: #6B4636;
      --text-muted: #6B4636;
      --primary: #A33346;
      --primary-hover: #8E2A3B;
      --primary-press: #7A2231;
      --on-primary: #FCFAF6;
      --accent: #6B4636;
      --danger: #B3261E;
      --success: #4A662E;
      --warning: #8F5B10;
      --shadow: 0 4px 16px rgba(51, 44, 41, 0.08);
    }
    html.dark-theme,
    body.dark-theme {
      --bg: #1E1917;
      --surface: #26201D;
      --surface-card: #302824;
      --line: #4A3E38;
      --border: #4A3E38;
      --text: #F5EFE6;
      --text-2: #D2B8A3;
      --text-muted: #D2B8A3;
      --primary: #C84B60;
      --primary-hover: #B33C50;
      --primary-press: #9B3042;
      --on-primary: #FCFAF6;
      --accent: #D2B8A3;
      --shadow: 0 4px 16px rgba(51, 44, 41, 0.14);
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: 'Heebo', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--text); direction: rtl; line-height: 1.6; }
    .wrap { max-width: 720px; margin: 0 auto; padding: 20px 16px 60px; }
    .brand-pill { display: inline-flex; align-items: center; gap: 6px; background: rgba(163, 51, 70, 0.10); color: var(--primary); border: 1px solid var(--border); padding: 5px 12px; border-radius: 999px; font-weight: 700; font-size: 0.84rem; margin-bottom: 12px; }
    .hero { width: 100%; max-height: 360px; object-fit: cover; border-radius: 18px; margin-bottom: 16px; border: 1px solid var(--border); box-shadow: var(--shadow); }
    h1 { font-family: 'Frank Ruhl Libre', 'Heebo', serif; font-size: 1.9rem; font-weight: 700; color: var(--text); margin-bottom: 8px; }
    .desc { color: var(--text-2); margin-bottom: 14px; font-size: 0.98rem; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 18px; }
    .chip { background: var(--surface); color: var(--accent); border: 1px solid var(--border); padding: 4px 10px; border-radius: 999px; font-size: 0.8rem; font-weight: 700; text-decoration: none; }
    .cta-row { display: flex; flex-wrap: wrap; gap: 10px; margin: 18px 0 24px; }
    .btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; padding: 12px 20px; border-radius: 12px; font-weight: 700; text-decoration: none; font-size: 0.95rem; transition: background-color 0.15s ease; }
    .btn-primary { background: var(--primary); color: var(--on-primary); flex: 1; }
    .btn-primary:hover { background: var(--primary-hover); }
    .btn-primary:active { background: var(--primary-press); }
    .btn-secondary { background: var(--surface); color: var(--primary); border: 1.5px solid var(--primary); }
    .card { background: var(--surface-card); border: 1px solid var(--border); border-radius: 16px; padding: 18px; margin-bottom: 16px; box-shadow: var(--shadow); }
    h2 { font-size: 1.15rem; color: var(--accent); margin-bottom: 10px; }
    ul, ol { padding-right: 20px; }
    li { margin-bottom: 8px; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="brand-pill">${esc(branding.ownerBadgeEmoji)} ${esc(branding.ownerLogoText)}</div>
    ${ogImage ? `<img class="hero" src="${esc(ogImage)}" alt="${esc(title)}">` : ''}
    <h1>${esc(title)}</h1>
    <p class="desc">${esc(desc)}</p>
    ${collections.length > 0 ? `<div class="chips">${collections.map((c) => `<a class="chip" href="/c/${esc(c.slug)}">${esc(c.icon)} ${esc(c.name)}</a>`).join('')}</div>` : ''}
    <div class="cta-row">
      <a class="btn btn-primary" href="${esc(openAppUrl)}">💾 פתח ושמור לספר המתכונים שלי</a>
      <a class="btn btn-secondary" href="/app">📖 לכל המתכונים</a>
    </div>
    <div class="card">
      <h2>🛒 מצרכים (${ingredients.length})</h2>
      <ul>
        ${ingredients.map((ing) => `<li>${esc(ing.amount != null ? `${ing.amount} ${ing.unit || ''} ` : (ing.unit ? `${ing.unit} ` : ''))}${esc(ing.name || ing.originalText || '')}</li>`).join('')}
      </ul>
    </div>
    <div class="card">
      <h2>👩‍🍳 הוראות הכנה (${instructions.length})</h2>
      <ol>
        ${instructions.map((st) => `<li>${esc(st.instruction || '')}</li>`).join('')}
      </ol>
    </div>
  </div>
</body>
</html>`;
}

export function renderPublicCollectionHtml(params: {
  collection: CollectionRecord;
  recipes: CuratedRecipeRecord[];
  branding: CuratedOwnerSettings;
  canonicalUrl: string;
}): string {
  const { collection, recipes, branding, canonicalUrl } = params;
  const subtitle = collection.subtitle || `${recipes.length} מתכונים נבחרים`;
  const ogDesc = collection.subtitle
    ? `${collection.subtitle} • ${recipes.length} מתכונים מתוך ${branding.ownerLogoText}`
    : `${recipes.length} מתכונים מתוך ${branding.ownerLogoText}`;
  const ogImage = collection.coverImage || recipes[0]?.coverImage || 'https://images.unsplash.com/photo-1498837167922-ddd27525d352?w=1200&auto=format&fit=crop';
  const openAppUrl = `/app?collection=${encodeURIComponent(collection.slug)}`;

  return `<!DOCTYPE html>
<html lang="he" dir="rtl">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${esc(collection.name)} — ${esc(subtitle)} | ${esc(branding.ownerLogoText)}</title>
  <meta name="description" content="${esc(ogDesc)}">
  <meta property="og:type" content="website">
  <meta property="og:title" content="${esc(collection.icon)} ${esc(collection.name)} — ${esc(subtitle)}">
  <meta property="og:description" content="${esc(ogDesc)}">
  <meta property="og:image" content="${esc(ogImage)}">
  <meta property="og:url" content="${esc(canonicalUrl)}">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Frank+Ruhl+Libre:wght@700&family=Heebo:wght@400;500;700&display=swap" rel="stylesheet">
  <style>
    :root {
      --bg: #F5EFE6;
      --surface: #FCFAF6;
      --surface-card: #FCFAF6;
      --line: #D8C4AE;
      --border: #D8C4AE;
      --text: #332C29;
      --text-2: #6B4636;
      --text-muted: #6B4636;
      --primary: #A33346;
      --primary-hover: #8E2A3B;
      --primary-press: #7A2231;
      --on-primary: #FCFAF6;
      --accent: #6B4636;
      --danger: #B3261E;
      --success: #4A662E;
      --warning: #8F5B10;
      --shadow: 0 4px 16px rgba(51, 44, 41, 0.08);
    }
    html.dark-theme,
    body.dark-theme {
      --bg: #1E1917;
      --surface: #26201D;
      --surface-card: #302824;
      --line: #4A3E38;
      --border: #4A3E38;
      --text: #F5EFE6;
      --text-2: #D2B8A3;
      --text-muted: #D2B8A3;
      --primary: #C84B60;
      --primary-hover: #B33C50;
      --primary-press: #9B3042;
      --on-primary: #FCFAF6;
      --accent: #D2B8A3;
      --shadow: 0 4px 16px rgba(51, 44, 41, 0.14);
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: 'Heebo', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--text); direction: rtl; line-height: 1.5; }
    .wrap { max-width: 820px; margin: 0 auto; padding: 20px 16px 60px; }
    .hero-card { border-radius: 20px; padding: 26px 22px; color: var(--on-primary); background: ${esc(collection.colorGradient)}; margin-bottom: 20px; box-shadow: var(--shadow); }
    .hero-icon { font-size: 2.6rem; margin-bottom: 8px; }
    .hero-card h1 { font-family: 'Frank Ruhl Libre', 'Heebo', serif; font-size: 1.95rem; font-weight: 700; margin-bottom: 4px; }
    .hero-sub { font-size: 1rem; opacity: 0.92; margin-bottom: 14px; }
    .hero-btn { display: inline-flex; align-items: center; gap: 8px; background: var(--surface); color: var(--primary); padding: 10px 18px; border-radius: 12px; font-weight: 700; text-decoration: none; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 14px; }
    .rcard { background: var(--surface-card); border: 1px solid var(--border); border-radius: 14px; overflow: hidden; text-decoration: none; color: inherit; display: flex; flex-direction: column; box-shadow: var(--shadow); }
    .rcard img { width: 100%; height: 150px; object-fit: cover; }
    .rcard-body { padding: 12px; }
    .rcard-title { font-weight: 700; font-size: 0.96rem; color: var(--text); margin-bottom: 4px; }
    .rcard-meta { font-size: 0.78rem; color: var(--text-muted); }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="hero-card">
      <div class="hero-icon">${esc(collection.icon)}</div>
      <h1>${esc(collection.name)}</h1>
      <div class="hero-sub">${esc(subtitle)} • ${recipes.length} מתכונים</div>
      <a class="hero-btn" href="${esc(openAppUrl)}">📖 פתח את הקבוצה באפליקציה</a>
    </div>
    <div class="grid">
      ${recipes.map((rec) => `
        <a class="rcard" href="/r/${esc(rec.slug)}">
          <img src="${esc(rec.coverImage || rec.recipePayload?.imageUrl || ogImage)}" alt="${esc(rec.recipePayload?.title || '')}">
          <div class="rcard-body">
            <div class="rcard-title">${esc(rec.recipePayload?.title || 'מתכון')}</div>
            <div class="rcard-meta">⏱️ ${esc(rec.recipePayload?.totalTimeMinutes ? rec.recipePayload.totalTimeMinutes + " דק'" : '--')}</div>
          </div>
        </a>
      `).join('')}
    </div>
  </div>
</body>
</html>`;
}
