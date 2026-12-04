// Secret Admin Dashboard for MyRecipesApp - v2.5.0 Light/Dark Theme & Responsive Overhaul
export function getAdminDashboardHtml(): string {
  return `<!DOCTYPE html>
<html lang="he" dir="rtl" data-theme="light">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <meta name="theme-color" id="admin-theme-color" content="#F5F2EA">
  <title>לוח בקרה וניהול | ספר המתכונים שלי</title>
  <script>
    // Apply theme from app localStorage before first paint to prevent flash
    (function () {
      try {
        var raw = localStorage.getItem('my_recipes_theme') || 'light';
        var resolved = raw === 'dark'
          ? 'dark'
          : (raw === 'system'
              ? (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
              : 'light');
        var isDark = resolved === 'dark';
        document.documentElement.setAttribute('data-theme', resolved);
        document.documentElement.classList.toggle('dark-theme', isDark);
        var meta = document.getElementById('admin-theme-color');
        if (meta) meta.setAttribute('content', isDark ? '#0f172a' : '#F5F2EA');
      } catch (_e) {}
    })();
  </script>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Heebo:wght@300;400;500;600;700;800;900&display=swap" rel="stylesheet">
  <style>
    /* Light Theme (Default when my_recipes_theme is 'light' or missing) */
    :root,
    html[data-theme="light"] {
      --adm-bg: #f8fafc;
      --adm-surface: #ffffff;
      --adm-surface-2: #f1f5f9;
      --adm-surface-hover: #e2e8f0;
      --adm-border: #e2e8f0;
      --adm-border-strong: #cbd5e1;
      --adm-border-subtle: rgba(15, 23, 42, 0.08);
      --adm-border-focus: #5E7259;
      --adm-text: #0f172a;
      --adm-muted: #475569;
      --adm-dim: #64748b;
      --adm-primary: #5E7259;
      --adm-primary-hover: #51644C;
      --adm-primary-ink: #ffffff;
      --adm-primary-soft: rgba(94, 114, 89, 0.12);
      --adm-primary-border: rgba(94, 114, 89, 0.32);
      --adm-accent: #4f46e5;
      --adm-danger: #b91c1c;
      --adm-danger-bg: #fee2e2;
      --adm-danger-border: #fca5a5;
      --adm-warning: #b45309;
      --adm-warning-bg: #fef3c7;
      --adm-warning-border: #fcd34d;
      --adm-success: #5E7259;
      --adm-success-bg: #DCE2D5;
      --adm-success-border: #A8B5A0;
      --adm-info: #1d4ed8;
      --adm-info-bg: #dbeafe;
      --adm-info-border: #93c5fd;
      --adm-badge-bg: #f1f5f9;
      --adm-guide-bg: #eef2ff;
      --adm-guide-border: #c7d2fe;
      --adm-guide-title: #3730a3;
      --adm-guide-text: #312e81;
      --adm-guide-step-bg: #ffffff;
      --adm-guide-step-border: #e0e7ff;
      --adm-shadow-sm: 0 1px 2px rgba(15, 23, 42, 0.06);
      --adm-shadow-md: 0 10px 25px rgba(15, 23, 42, 0.12);
      --adm-shadow-lg: 0 20px 45px rgba(15, 23, 42, 0.18);
      --adm-overlay-bg: rgba(15, 23, 42, 0.55);
      --adm-toast-success: #5E7259;
      --adm-toast-error: #b91c1c;

      /* Semantic aliases for backward compatibility */
      --bg: var(--adm-bg);
      --bg-surface: var(--adm-surface);
      --bg-card: var(--adm-surface-2);
      --bg-card-hover: var(--adm-surface-hover);
      --border: var(--adm-border);
      --border-focus: var(--adm-border-focus);
      --primary: var(--adm-primary);
      --primary-hover: var(--adm-primary-hover);
      --accent: var(--adm-accent);
      --text: var(--adm-text);
      --text-muted: var(--adm-muted);
      --text-dim: var(--adm-dim);
      --danger: var(--adm-danger);
      --danger-bg: var(--adm-danger-bg);
      --warning: var(--adm-warning);
      --warning-bg: var(--adm-warning-bg);
      --success: var(--adm-success);
      --success-bg: var(--adm-success-bg);
      --info: var(--adm-info);
      --info-bg: var(--adm-info-bg);

      --sidebar-width: 248px;
      --header-height: 60px;
      --bottom-bar-height: 64px;
    }

    /* Dark Theme (When my_recipes_theme === 'dark' or system dark) */
    html.dark-theme,
    html[data-theme="dark"],
    body.dark-theme {
      --adm-bg: #0b0f19;
      --adm-surface: #111827;
      --adm-surface-2: #1f2937;
      --adm-surface-hover: #283548;
      --adm-border: #1e293b;
      --adm-border-strong: #334155;
      --adm-border-subtle: rgba(255, 255, 255, 0.08);
      --adm-border-focus: #879783;
      --adm-text: #f8fafc;
      --adm-muted: #94a3b8;
      --adm-dim: #64748b;
      --adm-primary: #879783;
      --adm-primary-hover: #A8B5A0;
      --adm-primary-ink: #2F332D;
      --adm-primary-soft: rgba(135, 151, 131, 0.16);
      --adm-primary-border: rgba(135, 151, 131, 0.42);
      --adm-accent: #818cf8;
      --adm-danger: #f87171;
      --adm-danger-bg: rgba(239, 68, 68, 0.16);
      --adm-danger-border: rgba(239, 68, 68, 0.45);
      --adm-warning: #fbbf24;
      --adm-warning-bg: rgba(245, 158, 11, 0.16);
      --adm-warning-border: rgba(245, 158, 11, 0.45);
      --adm-success: #A8B5A0;
      --adm-success-bg: rgba(135, 151, 131, 0.16);
      --adm-success-border: rgba(135, 151, 131, 0.45);
      --adm-info: #60a5fa;
      --adm-info-bg: rgba(59, 130, 246, 0.16);
      --adm-info-border: rgba(59, 130, 246, 0.45);
      --adm-badge-bg: #1f2937;
      --adm-guide-bg: rgba(99, 102, 241, 0.10);
      --adm-guide-border: rgba(99, 102, 241, 0.35);
      --adm-guide-title: #a5b4fc;
      --adm-guide-text: #e0e7ff;
      --adm-guide-step-bg: rgba(17, 24, 39, 0.72);
      --adm-guide-step-border: rgba(99, 102, 241, 0.25);
      --adm-shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.35);
      --adm-shadow-md: 0 10px 25px rgba(0, 0, 0, 0.50);
      --adm-shadow-lg: 0 22px 45px rgba(0, 0, 0, 0.65);
      --adm-overlay-bg: rgba(0, 0, 0, 0.75);
      --adm-toast-success: #5E7259;
      --adm-toast-error: #b91c1c;
    }

    * { box-sizing: border-box; margin: 0; padding: 0; -webkit-tap-highlight-color: transparent; }

    body {
      font-family: 'Heebo', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background-color: var(--adm-bg);
      color: var(--adm-text);
      min-height: 100vh;
      direction: rtl;
      overflow-x: hidden;
      transition: background-color 0.2s ease, color 0.2s ease;
    }

    /* RTL App-Shell Layout */
    .app-shell {
      display: flex;
      min-height: 100vh;
    }

    /* Desktop Sidebar (RTL: pinned to right) */
    .app-sidebar {
      width: var(--sidebar-width);
      background: var(--adm-surface);
      border-left: 1px solid var(--adm-border);
      position: fixed;
      top: 0;
      right: 0;
      bottom: 0;
      display: flex;
      flex-direction: column;
      z-index: 90;
      transition: background-color 0.2s ease, border-color 0.2s ease;
    }

    .sidebar-header {
      height: var(--header-height);
      padding: 0 18px;
      display: flex;
      align-items: center;
      gap: 10px;
      border-bottom: 1px solid var(--adm-border);
    }

    .brand-title {
      font-size: 1.05rem;
      font-weight: 800;
      letter-spacing: -0.3px;
      color: var(--adm-text);
    }

    .sidebar-nav {
      flex: 1;
      padding: 14px 10px;
      display: flex;
      flex-direction: column;
      gap: 4px;
      overflow-y: auto;
    }

    .nav-item {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 10px 14px;
      border-radius: 10px;
      color: var(--adm-muted);
      font-family: inherit;
      font-size: 0.9rem;
      font-weight: 600;
      cursor: pointer;
      border: 1px solid transparent;
      background: transparent;
      width: 100%;
      text-align: right;
      transition: all 0.16s ease;
      min-height: 42px;
      white-space: nowrap;
    }

    .nav-item:hover {
      background: var(--adm-surface-2);
      color: var(--adm-text);
    }

    .nav-item.active {
      background: var(--adm-primary-soft);
      border-color: var(--adm-primary-border);
      color: var(--adm-primary);
    }

    .sidebar-footer {
      padding: 14px;
      border-top: 1px solid var(--adm-border);
      font-size: 0.76rem;
      color: var(--adm-dim);
      text-align: center;
      line-height: 1.5;
    }

    /* Main Content Area */
    .app-main {
      flex: 1;
      margin-right: var(--sidebar-width);
      display: flex;
      flex-direction: column;
      min-width: 0;
    }

    /* Top Navigation Bar */
    .top-bar {
      height: var(--header-height);
      background: var(--adm-surface);
      border-bottom: 1px solid var(--adm-border);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 0 22px;
      position: sticky;
      top: 0;
      z-index: 80;
    }

    .top-bar-right {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
      flex: 1;
    }

    .top-bar-left {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-shrink: 0;
    }

    .page-heading {
      font-size: 1.12rem;
      font-weight: 800;
      color: var(--adm-text);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      min-width: 0;
    }

    .db-status-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 4px 11px;
      border-radius: 999px;
      font-size: 0.78rem;
      font-weight: 700;
      background: var(--adm-success-bg);
      border: 1px solid var(--adm-success-border);
      color: var(--adm-success);
      white-space: nowrap;
      flex-shrink: 0;
    }

    .db-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--adm-success);
      display: inline-block;
      flex-shrink: 0;
    }

    .db-label-short {
      display: none;
    }

    .btn-logout {
      background: transparent;
      border: 1px solid var(--adm-border-strong);
      color: var(--adm-muted);
      padding: 7px 13px;
      border-radius: 8px;
      cursor: pointer;
      font-family: inherit;
      font-weight: 700;
      font-size: 0.84rem;
      min-height: 36px;
      white-space: nowrap;
      flex-shrink: 0;
      transition: all 0.18s ease;
    }

    .btn-logout:hover {
      background: var(--adm-danger-bg);
      border-color: var(--adm-danger-border);
      color: var(--adm-danger);
    }

    /* Container for Views */
    .view-content {
      padding: 20px 20px 80px;
      max-width: 1280px;
      width: 100%;
      margin: 0 auto;
    }

    /* Reusable Compact Stat Strip (Overview + Growth Funnel) */
    .admin-stat-strip {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(145px, 1fr));
      gap: 10px;
      margin-bottom: 20px;
    }

    .admin-stat-item {
      background: var(--adm-surface);
      border: 1px solid var(--adm-border);
      border-radius: 12px;
      padding: 8px 12px;
      min-height: 58px;
      max-height: 66px;
      display: flex;
      align-items: center;
      gap: 10px;
      box-shadow: var(--adm-shadow-sm);
      min-width: 0;
    }

    .admin-stat-icon {
      width: 34px;
      height: 34px;
      border-radius: 9px;
      background: var(--adm-surface-2);
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 1.05rem;
      flex-shrink: 0;
    }

    .admin-stat-body {
      display: flex;
      flex-direction: column;
      min-width: 0;
      line-height: 1.2;
    }

    .admin-stat-value {
      font-size: 1.18rem;
      font-weight: 900;
      color: var(--adm-text);
      letter-spacing: -0.3px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .admin-stat-label {
      font-size: 0.74rem;
      font-weight: 600;
      color: var(--adm-muted);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      margin-top: 2px;
    }

    /* Standard Dashboard Card */
    .card {
      background: var(--adm-surface);
      border: 1px solid var(--adm-border);
      border-radius: 14px;
      padding: 18px 20px;
      margin-bottom: 20px;
      box-shadow: var(--adm-shadow-sm);
    }

    .card-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 14px;
      flex-wrap: wrap;
      gap: 10px;
    }

    .card-title {
      font-size: 1.05rem;
      font-weight: 800;
      color: var(--adm-text);
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .card-desc {
      font-size: 0.86rem;
      color: var(--adm-muted);
      line-height: 1.5;
      margin-bottom: 14px;
    }

    /* Collapsible Explainer Box (Growth Tab) */
    .guide-box {
      background: var(--adm-guide-bg);
      border: 1px solid var(--adm-guide-border);
      border-radius: 12px;
      margin-bottom: 18px;
      overflow: hidden;
    }

    .guide-box-toggle {
      width: 100%;
      background: transparent;
      border: none;
      padding: 13px 16px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
      cursor: pointer;
      font-family: inherit;
      font-weight: 800;
      color: var(--adm-guide-title);
      font-size: 0.92rem;
      text-align: right;
    }

    .guide-box-chevron {
      font-size: 0.85rem;
      transition: transform 0.2s ease;
      flex-shrink: 0;
    }

    .guide-box.collapsed .guide-box-chevron {
      transform: rotate(180deg);
    }

    .guide-box-body {
      padding: 0 16px 14px;
      font-size: 0.85rem;
      line-height: 1.55;
      color: var(--adm-guide-text);
    }

    .guide-box.collapsed .guide-box-body {
      display: none;
    }

    .guide-steps {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(195px, 1fr));
      gap: 10px;
      margin-top: 10px;
    }

    .guide-step {
      background: var(--adm-guide-step-bg);
      border: 1px solid var(--adm-guide-step-border);
      border-radius: 8px;
      padding: 10px 12px;
      color: var(--adm-text);
    }

    .guide-step-title {
      font-weight: 800;
      font-size: 0.82rem;
      color: var(--adm-guide-title);
      margin-bottom: 4px;
    }

    /* Forms */
    .form-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
      gap: 12px;
      align-items: flex-end;
    }

    .trend-publish-grid {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: 12px;
      align-items: flex-end;
    }

    .form-group {
      display: flex;
      flex-direction: column;
      gap: 5px;
      min-width: 0;
    }

    .form-label {
      font-size: 0.8rem;
      font-weight: 700;
      color: var(--adm-muted);
    }

    .form-input,
    .form-select,
    .input-field {
      background: var(--adm-surface-2);
      border: 1px solid var(--adm-border-strong);
      border-radius: 10px;
      color: var(--adm-text);
      font-family: inherit;
      font-size: 0.9rem;
      padding: 9px 13px;
      min-height: 42px;
      outline: none;
      transition: border-color 0.16s ease, background-color 0.16s ease;
      width: 100%;
    }

    .form-input::placeholder,
    .input-field::placeholder {
      color: var(--adm-dim);
    }

    .form-input:focus,
    .form-select:focus,
    .input-field:focus {
      border-color: var(--adm-border-focus);
      background: var(--adm-surface);
    }

    /* Action Buttons (never wrap onto multiple lines) */
    .btn-action {
      background: var(--adm-primary);
      color: var(--adm-primary-ink);
      border: 1px solid transparent;
      border-radius: 10px;
      font-family: inherit;
      font-weight: 800;
      font-size: 0.86rem;
      padding: 0 16px;
      min-height: 40px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      white-space: nowrap;
      flex-shrink: 0;
      transition: background 0.16s ease, border-color 0.16s ease;
    }

    .btn-action:hover {
      background: var(--adm-primary-hover);
    }

    .btn-action:disabled {
      opacity: 0.48;
      cursor: not-allowed;
    }

    .btn-secondary {
      background: var(--adm-surface-2);
      border: 1px solid var(--adm-border-strong);
      color: var(--adm-text);
    }

    .btn-secondary:hover {
      background: var(--adm-surface-hover);
    }

    .btn-sm {
      padding: 4px 10px;
      min-height: 32px;
      font-size: 0.8rem;
      border-radius: 8px;
    }

    .btn-icon {
      padding: 4px 9px;
      min-height: 32px;
      min-width: 34px;
      font-size: 0.86rem;
      border-radius: 8px;
    }

    .btn-danger-text {
      color: var(--adm-danger);
    }

    /* Badges */
    .status-badge {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 3px 9px;
      border-radius: 999px;
      font-size: 0.74rem;
      font-weight: 800;
      white-space: nowrap;
      flex-shrink: 0;
    }

    .status-badge.active,
    .status-badge.approved,
    .status-badge.success {
      background: var(--adm-success-bg);
      border: 1px solid var(--adm-success-border);
      color: var(--adm-success);
    }

    .status-badge.disabled,
    .status-badge.inactive,
    .status-badge.rejected {
      background: var(--adm-danger-bg);
      border: 1px solid var(--adm-danger-border);
      color: var(--adm-danger);
    }

    .status-badge.warning,
    .status-badge.pending,
    .status-badge.referral_only {
      background: var(--adm-warning-bg);
      border: 1px solid var(--adm-warning-border);
      color: var(--adm-warning);
    }

    .status-badge.info {
      background: var(--adm-info-bg);
      border: 1px solid var(--adm-info-border);
      color: var(--adm-info);
    }

    .status-badge.neutral {
      background: var(--adm-badge-bg);
      border: 1px solid var(--adm-border-strong);
      color: var(--adm-muted);
    }

    /* LTR Technical Values & Tap-to-Expand Truncation */
    .ltr-island {
      direction: ltr;
      unicode-bidi: isolate;
      display: inline-block;
      text-align: left;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }

    .tech-truncate {
      direction: ltr;
      unicode-bidi: isolate;
      text-align: left;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      display: inline-block;
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      vertical-align: bottom;
      cursor: pointer;
    }

    .tech-truncate.expanded {
      white-space: normal;
      word-break: break-all;
      overflow: visible;
    }

    .text-truncate-tap {
      display: inline-block;
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      vertical-align: bottom;
      cursor: pointer;
    }

    .text-truncate-tap.expanded {
      white-space: normal;
      word-break: break-word;
      overflow: visible;
    }

    /* Users Toolbar, Filter Pills & Pagination */
    .users-toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 14px;
    }

    .users-search-wrap {
      flex: 1 1 240px;
      min-width: 180px;
    }

    .filter-pills {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      align-items: center;
    }

    .filter-pill {
      background: var(--adm-surface-2);
      border: 1px solid var(--adm-border-strong);
      color: var(--adm-muted);
      border-radius: 999px;
      padding: 6px 12px;
      font-family: inherit;
      font-size: 0.8rem;
      font-weight: 700;
      cursor: pointer;
      white-space: nowrap;
      flex-shrink: 0;
      transition: all 0.15s ease;
    }

    .filter-pill:hover {
      color: var(--adm-text);
      background: var(--adm-surface-hover);
    }

    .filter-pill.active {
      background: var(--adm-primary-soft);
      border-color: var(--adm-primary-border);
      color: var(--adm-primary);
    }

    .pagination-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-top: 14px;
      padding-top: 12px;
      border-top: 1px solid var(--adm-border);
      flex-wrap: wrap;
    }

    .pagination-info {
      font-size: 0.84rem;
      font-weight: 700;
      color: var(--adm-muted);
    }

    .pagination-controls {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    /* Users Mobile Compact Cards */
    .users-mobile-list {
      display: none;
      flex-direction: column;
      gap: 10px;
    }

    .user-mobile-card {
      background: var(--adm-surface);
      border: 1px solid var(--adm-border);
      border-radius: 12px;
      padding: 12px;
      box-shadow: var(--adm-shadow-sm);
    }

    .user-mobile-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }

    .user-mobile-identity {
      min-width: 0;
      flex: 1;
    }

    .user-mobile-name {
      font-weight: 800;
      font-size: 0.92rem;
      color: var(--adm-text);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .user-mobile-email {
      font-size: 0.78rem;
      color: var(--adm-muted);
      margin-top: 2px;
      max-width: 100%;
    }

    .user-mobile-meta {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-top: 10px;
      padding-top: 8px;
      border-top: 1px dashed var(--adm-border-subtle);
      flex-wrap: wrap;
    }

    .user-mobile-badges {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }

    .user-mobile-details {
      display: none;
      margin-top: 10px;
      padding: 10px;
      background: var(--adm-surface-2);
      border-radius: 8px;
      font-size: 0.8rem;
      color: var(--adm-muted);
      flex-direction: column;
      gap: 6px;
    }

    .user-mobile-card.expanded .user-mobile-details {
      display: flex;
    }

    .user-mobile-chevron {
      background: var(--adm-surface-2);
      border: 1px solid var(--adm-border-strong);
      color: var(--adm-muted);
      width: 30px;
      height: 30px;
      border-radius: 8px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      transition: transform 0.18s ease;
    }

    .user-mobile-card.expanded .user-mobile-chevron {
      transform: rotate(180deg);
    }

    /* Curated Collections & Recipes Rows (Desktop + Mobile Overflow Menu) */
    .curated-row {
      border: 1px solid var(--adm-border);
      border-radius: 12px;
      background: var(--adm-surface);
      padding: 12px 14px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      position: relative;
    }

    .curated-row-main {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
      flex: 1;
    }

    .curated-row-icon {
      font-size: 1.35rem;
      width: 38px;
      height: 38px;
      display: flex;
      align-items: center;
      justify-content: center;
      border-radius: 10px;
      flex-shrink: 0;
    }

    .curated-row-thumb {
      width: 40px;
      height: 40px;
      border-radius: 10px;
      object-fit: cover;
      flex-shrink: 0;
      display: block;
      background: var(--adm-surface-2);
      border: 1px solid var(--adm-border);
      overflow: hidden;
    }

    .curated-row-info {
      min-width: 0;
      flex: 1;
    }

    .curated-row-title-line {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }

    .curated-row-title {
      font-weight: 800;
      color: var(--adm-text);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      min-width: 0;
    }

    .curated-row-sub {
      font-size: 0.8rem;
      color: var(--adm-muted);
      margin-top: 2px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .curated-row-actions {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }

    .row-menu-btn {
      display: none;
      background: var(--adm-surface-2);
      border: 1px solid var(--adm-border-strong);
      color: var(--adm-text);
      width: 34px;
      height: 34px;
      border-radius: 8px;
      cursor: pointer;
      font-size: 1.15rem;
      font-weight: 800;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }

    /* Published Discover List */
    .discover-list {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(min(280px, 100%), 1fr));
      gap: 12px;
    }

    .discover-item {
      display: flex;
      gap: 12px;
      padding: 12px;
      border: 1px solid var(--adm-border);
      border-radius: 12px;
      background: var(--adm-surface-2);
      min-width: 0;
    }

    .discover-thumb {
      width: 64px;
      height: 64px;
      border-radius: 10px;
      object-fit: cover;
      flex-shrink: 0;
      display: block;
      background: var(--adm-surface-2);
      border: 1px solid var(--adm-border);
      overflow: hidden;
    }

    .dark-theme .discover-thumb[data-placeholder="1"],
    .dark-theme .curated-row-thumb[data-placeholder="1"] {
      background: var(--adm-surface-2);
      border-color: var(--adm-border);
    }

    .discover-meta {
      min-width: 0;
      flex: 1;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .discover-title {
      font-weight: 800;
      font-size: 0.9rem;
      color: var(--adm-text);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .discover-sub {
      font-size: 0.78rem;
      color: var(--adm-muted);
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
    }

    /* Table Wrappers & Card Responsive */
    .table-container {
      overflow-x: auto;
      border-radius: 10px;
      border: 1px solid var(--adm-border);
      background: var(--adm-surface);
    }

    .admin-table {
      width: 100%;
      border-collapse: collapse;
      text-align: right;
      font-size: 0.86rem;
    }

    .admin-table th {
      background: var(--adm-surface-2);
      color: var(--adm-muted);
      font-weight: 700;
      padding: 11px 14px;
      border-bottom: 1px solid var(--adm-border);
      white-space: nowrap;
    }

    .admin-table td {
      padding: 12px 14px;
      border-bottom: 1px solid var(--adm-border-subtle);
      color: var(--adm-text);
      max-width: 260px;
      vertical-align: middle;
    }

    .admin-table td.actions-cell {
      max-width: none;
      white-space: nowrap;
    }

    .actions-row {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }

    .admin-table tr:last-child td {
      border-bottom: none;
    }

    .store-inline-input {
      width: 58px;
      padding: 4px 6px;
      font-size: 12px;
      border-radius: 6px;
      border: 1px solid var(--adm-border-strong);
      background: var(--adm-surface-2);
      color: var(--adm-text);
      text-align: center;
    }

    /* Mobile Responsive Rules (<= 768px) */
    @media (max-width: 768px) {
      .app-sidebar {
        display: none;
      }
      .app-main {
        margin-right: 0;
      }
      .top-bar {
        padding: 0 12px;
        gap: 8px;
      }
      .page-heading {
        font-size: 0.98rem;
      }
      .db-label-full {
        display: none;
      }
      .db-label-short {
        display: inline;
      }
      .db-status-pill {
        padding: 4px 8px;
        font-size: 0.72rem;
      }
      .btn-logout {
        padding: 6px 10px;
        font-size: 0.78rem;
        min-height: 34px;
      }
      .view-content {
        padding: 14px 12px 84px;
      }
      .card {
        padding: 14px;
        margin-bottom: 14px;
      }

      /* Compact Horizontal Snap-Scroll Stat Strip on Mobile */
      .admin-stat-strip {
        display: flex;
        overflow-x: auto;
        scroll-snap-type: x mandatory;
        gap: 8px;
        padding-bottom: 4px;
        margin-bottom: 14px;
        -webkit-overflow-scrolling: touch;
      }
      .admin-stat-strip::-webkit-scrollbar {
        height: 4px;
      }
      .admin-stat-item {
        flex: 0 0 auto;
        min-width: 132px;
        max-width: 170px;
        height: 58px;
        scroll-snap-align: start;
        padding: 8px 10px;
      }

      /* Stack Discovery publish form & list on mobile */
      .trend-publish-grid {
        grid-template-columns: 1fr;
      }
      .trend-publish-grid .btn-action {
        width: 100%;
      }
      .discover-list {
        grid-template-columns: 1fr;
      }
      .discover-item {
        padding: 10px;
        gap: 10px;
      }
      .discover-thumb {
        width: 56px;
        height: 56px;
      }

      /* Users: switch desktop table to compact mobile cards */
      .users-desktop-table {
        display: none;
      }
      .users-mobile-list {
        display: flex;
      }

      /* Curated collection & recipe rows: single-line header + overflow menu */
      .curated-row {
        flex-wrap: wrap;
        padding: 10px 12px;
        gap: 8px;
      }
      .row-menu-btn {
        display: inline-flex;
      }
      .curated-row-actions {
        display: none;
        width: 100%;
        padding-top: 8px;
        border-top: 1px dashed var(--adm-border-subtle);
        justify-content: flex-end;
        flex-wrap: wrap;
      }
      .curated-row.menu-open .curated-row-actions {
        display: flex;
      }

      /* Transform responsive-cards tables into compact cards */
      .responsive-cards .table-container {
        border: none;
        background: transparent;
        overflow: visible;
      }
      .responsive-cards table,
      .responsive-cards thead,
      .responsive-cards tbody,
      .responsive-cards th,
      .responsive-cards td,
      .responsive-cards tr {
        display: block;
      }
      .responsive-cards thead tr {
        position: absolute;
        top: -9999px;
        left: -9999px;
      }
      .responsive-cards tr {
        background: var(--adm-surface);
        border: 1px solid var(--adm-border);
        border-radius: 12px;
        margin-bottom: 10px;
        padding: 10px 12px;
        box-shadow: var(--adm-shadow-sm);
      }
      .responsive-cards td {
        border: none;
        max-width: 100%;
        padding: 7px 0;
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 10px;
        text-align: left;
        border-bottom: 1px dashed var(--adm-border-subtle);
        min-width: 0;
      }
      .responsive-cards td > * {
        min-width: 0;
        max-width: 68%;
      }
      .responsive-cards td.actions-cell {
        white-space: normal;
      }
      .responsive-cards td:last-child {
        border-bottom: none;
        padding-top: 10px;
        justify-content: flex-end;
        flex-wrap: wrap;
      }
      .responsive-cards td:last-child > * {
        max-width: 100%;
      }
      .responsive-cards td::before {
        content: attr(data-label);
        font-weight: 700;
        font-size: 0.78rem;
        color: var(--adm-muted);
        text-align: right;
        flex-shrink: 0;
      }
      .responsive-cards td[colspan]::before {
        display: none;
      }
      .responsive-cards td[colspan] {
        justify-content: center;
        text-align: center;
      }
    }

    /* Mobile Bottom Navigation Bar */
    .mobile-bottom-nav {
      display: none;
      position: fixed;
      bottom: 0;
      left: 0;
      right: 0;
      height: var(--bottom-bar-height);
      background: var(--adm-surface);
      border-top: 1px solid var(--adm-border);
      z-index: 100;
      justify-content: space-around;
      align-items: center;
      padding: 0 4px;
    }

    @media (max-width: 768px) {
      .mobile-bottom-nav {
        display: flex;
      }
    }

    .bottom-nav-item {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 2px;
      color: var(--adm-muted);
      background: transparent;
      border: none;
      font-family: inherit;
      font-size: 0.7rem;
      font-weight: 700;
      flex: 1;
      height: 100%;
      min-height: 48px;
      cursor: pointer;
    }

    .bottom-nav-item.active {
      color: var(--adm-primary);
    }

    .bottom-nav-icon {
      font-size: 1.2rem;
    }

    /* Modal System (Closed by default with display:none and aria-hidden="true") */
    .modal-overlay {
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      bottom: 0;
      background: var(--adm-overlay-bg);
      backdrop-filter: blur(4px);
      display: none;
      align-items: center;
      justify-content: center;
      z-index: 2000;
      padding: 16px;
      opacity: 0;
      pointer-events: none;
      transition: opacity 0.2s ease;
    }

    .modal-overlay.active {
      display: flex;
      opacity: 1;
      pointer-events: auto;
    }

    .modal-card {
      background: var(--adm-surface);
      border: 1px solid var(--adm-border);
      border-radius: 16px;
      max-width: 520px;
      width: 100%;
      padding: 22px;
      box-shadow: var(--adm-shadow-lg);
      transform: translateY(14px);
      transition: transform 0.2s ease;
    }

    .modal-overlay.active .modal-card {
      transform: translateY(0);
    }

    .modal-title {
      font-size: 1.15rem;
      font-weight: 800;
      color: var(--adm-text);
      margin-bottom: 8px;
    }

    .modal-desc {
      font-size: 0.86rem;
      color: var(--adm-muted);
      line-height: 1.5;
      margin-bottom: 16px;
    }

    .modal-actions {
      display: flex;
      justify-content: flex-end;
      gap: 10px;
      margin-top: 18px;
    }

    /* Login Screen */
    #login-overlay {
      position: fixed;
      inset: 0;
      background: var(--adm-bg);
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 3000;
      padding: 16px;
    }

    .login-box {
      background: var(--adm-surface);
      border: 1px solid var(--adm-border);
      border-radius: 18px;
      max-width: 400px;
      width: 100%;
      padding: 30px 24px;
      text-align: center;
      box-shadow: var(--adm-shadow-lg);
    }

    /* Toast */
    #admin-toast {
      position: fixed;
      bottom: 24px;
      left: 50%;
      transform: translateX(-50%);
      background: var(--adm-toast-success);
      color: #ffffff;
      font-weight: 700;
      font-size: 0.88rem;
      padding: 11px 22px;
      border-radius: 999px;
      display: none;
      z-index: 4000;
      box-shadow: var(--adm-shadow-md);
      max-width: calc(100vw - 24px);
      text-align: center;
    }
  </style>
</head>
<body>

  <!-- 1. Master Login Overlay -->
  <div id="login-overlay">
    <div class="login-box">
      <div style="font-size: 2.6rem; margin-bottom: 10px;">🍳</div>
      <h2 style="font-size: 1.35rem; font-weight: 900; margin-bottom: 6px; color: var(--adm-text);">לוח בקרה וניהול</h2>
      <p style="font-size: 0.86rem; color: var(--adm-muted); margin-bottom: 22px;">ספר המתכונים שלי • כניסת מנהל בלבד</p>
      <form onsubmit="handleAdminLogin(event)">
        <div class="form-group" style="text-align: right; margin-bottom: 16px;">
          <label class="form-label" for="admin-password-input">סיסמת ניהול ראשית</label>
          <input type="password" id="admin-password-input" class="form-input" placeholder="הזן סיסמת Master..." required autofocus />
        </div>
        <div id="login-error" style="display: none; background: var(--adm-danger-bg); color: var(--adm-danger); border: 1px solid var(--adm-danger-border); border-radius: 10px; padding: 10px 12px; font-size: 0.86rem; font-weight: 700; margin-bottom: 14px; text-align: right;"></div>
        <button type="submit" id="login-btn" class="btn-action" style="width: 100%;">כניסה למערכת ⚡</button>
      </form>
    </div>
  </div>

  <!-- 2. Responsive App-Shell -->
  <div class="app-shell">

    <!-- Desktop Sidebar (Pinned Right) -->
    <aside class="app-sidebar">
      <div class="sidebar-header">
        <span style="font-size: 1.45rem;">🍳</span>
        <div>
          <div class="brand-title">ספר המתכונים שלי</div>
          <div style="font-size: 0.7rem; color: var(--adm-primary); font-weight: 800;">ADMIN CONTROL</div>
        </div>
      </div>
      <nav class="sidebar-nav">
        <button class="nav-item active" data-tab="overview" onclick="switchTab('overview')">
          <span>📊</span> סקירה כללית
        </button>
        <button class="nav-item" data-tab="promos" onclick="switchTab('promos')">
          <span>🎁</span> קופונים והטבות
        </button>
        <button class="nav-item" data-tab="users" onclick="switchTab('users')">
          <span>👥</span> משתמשים ו-VIP
        </button>
        <button class="nav-item" data-tab="trends" onclick="switchTab('trends')">
          <span>🔥</span> גילוי ויראלי
        </button>
        <button class="nav-item" data-tab="growth" onclick="switchTab('growth')">
          <span>🛒</span> צמיחה, רשתות ומוצרים
        </button>
        <button class="nav-item" data-tab="curated" onclick="switchTab('curated')">
          <span>👨‍🍳</span> מתכוני הבעלים וקבוצות
        </button>
      </nav>
      <div class="sidebar-footer">
        גרסה v2.5.5 (Build 69)<br>
        סביבת ייצור ענן
      </div>
    </aside>

    <!-- Main Content Container -->
    <div class="app-main">

      <!-- Top Bar -->
      <header class="top-bar">
        <div class="top-bar-right">
          <h1 class="page-heading" id="top-bar-heading">סקירה כללית</h1>
        </div>
        <div class="top-bar-left">
          <span class="db-status-pill" id="db-status-badge" title="Neon DB מחובר">
            <span class="db-dot" aria-hidden="true"></span>
            <span class="db-label-full">Neon DB מחובר</span>
            <span class="db-label-short">DB מחובר</span>
          </span>
          <button class="btn-logout" onclick="adminLogout()">יציאה 🚪</button>
        </div>
      </header>

      <!-- View 1: Overview -->
      <main id="view-overview" class="view-content">
        <div class="admin-stat-strip" aria-label="מדדי מערכת">
          <div class="admin-stat-item">
            <div class="admin-stat-icon" aria-hidden="true">👤</div>
            <div class="admin-stat-body">
              <span class="admin-stat-value" id="kpi-registered">-</span>
              <span class="admin-stat-label">רשומים (Google)</span>
            </div>
          </div>
          <div class="admin-stat-item">
            <div class="admin-stat-icon" aria-hidden="true">🕵️</div>
            <div class="admin-stat-body">
              <span class="admin-stat-value" id="kpi-guests">-</span>
              <span class="admin-stat-label">אורחים</span>
            </div>
          </div>
          <div class="admin-stat-item">
            <div class="admin-stat-icon" aria-hidden="true">👑</div>
            <div class="admin-stat-body">
              <span class="admin-stat-value" id="kpi-pro">-</span>
              <span class="admin-stat-label">VIP / Pro</span>
            </div>
          </div>
          <div class="admin-stat-item">
            <div class="admin-stat-icon" aria-hidden="true">📖</div>
            <div class="admin-stat-body">
              <span class="admin-stat-value" id="kpi-recipes">-</span>
              <span class="admin-stat-label">מתכונים בענן</span>
            </div>
          </div>
          <div class="admin-stat-item">
            <div class="admin-stat-icon" aria-hidden="true">🎁</div>
            <div class="admin-stat-body">
              <span class="admin-stat-value" id="kpi-promos">-</span>
              <span class="admin-stat-label">קופונים פעילים</span>
            </div>
          </div>
          <div class="admin-stat-item">
            <div class="admin-stat-icon" aria-hidden="true">⭐</div>
            <div class="admin-stat-body">
              <span class="admin-stat-value" id="kpi-vips">-</span>
              <span class="admin-stat-label">VIP Whitelist</span>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <h2 class="card-title">⚡ פעולות מהירות למנהל</h2>
          </div>
          <div style="display: flex; gap: 10px; flex-wrap: wrap;">
            <button class="btn-action" onclick="switchTab('promos')">🎁 יצירת קופון חדש</button>
            <button class="btn-action btn-secondary" onclick="switchTab('users')">👥 ניהול משתמשים</button>
            <button class="btn-action btn-secondary" onclick="switchTab('growth')">🛒 בדיקת רשתות מזון</button>
            <button class="btn-action btn-secondary" onclick="switchTab('trends')">🔥 פרסום לגילוי</button>
          </div>
        </div>

        <div class="card" id="recipe-image-repair-card">
          <div class="card-head">
            <h2 class="card-title">🖼️ תיקון תמונות מתכונים (Cloudinary)</h2>
          </div>
          <p style="margin: 0 0 12px; font-size: 0.88rem; color: var(--adm-text-muted);">
            סריקת תמונות מתכונים שפג תוקפן (Instagram / TikTok / Facebook) או חסרות, והעלאתן לאחסון קבוע ב-Cloudinary מבלי לדרוס תמונות קבועות קיימות.
          </p>
          <div style="display: flex; gap: 10px; flex-wrap: wrap; align-items: center;">
            <button id="btn-repair-dry-run" class="btn-action btn-secondary" onclick="runRecipeImageRepairAction(true)">🔍 הרץ בדיקה (Dry-Run)</button>
            <button id="btn-repair-apply" class="btn-action" onclick="runRecipeImageRepairAction(false)">🚀 בצע תיקון אמיתי</button>
          </div>
          <div id="repair-images-status" style="margin-top: 12px; font-size: 0.85rem; color: var(--adm-text-muted); display: none;"></div>
          <div id="repair-images-report" style="margin-top: 12px; display: none;"></div>
        </div>
      </main>

      <!-- View 2: Coupons & Promos -->
      <div id="view-promos" class="view-content" style="display: none;">
        <div class="card">
          <div class="card-head">
            <h2 class="card-title">🎁 יצירת קוד הטבה חדש</h2>
          </div>
          <form onsubmit="handleCreatePromo(event)">
            <div class="form-grid">
              <div class="form-group">
                <label class="form-label" for="promo-code">קוד ההטבה</label>
                <input type="text" id="promo-code" class="form-input" placeholder="למשל: CHEF2026, SUMMER50" required />
              </div>
              <div class="form-group">
                <label class="form-label" for="promo-type">סוג הטבה</label>
                <select id="promo-type" class="form-select">
                  <option value="lifetime_pro">Chef Pro לכל החיים (משפחה/שותפים)</option>
                  <option value="annual_pro">Chef Pro שנתי (12 חודשים)</option>
                  <option value="monthly_pro">Chef Pro חודשי</option>
                </select>
              </div>
              <div class="form-group">
                <label class="form-label" for="promo-max">מגבלת שימושים (ריק = ללא הגבלה)</label>
                <input type="number" id="promo-max" class="form-input" placeholder="ללא הגבלה" min="1" />
              </div>
              <div class="form-group">
                <label class="form-label" for="promo-notes">הערות / ייעוד</label>
                <input type="text" id="promo-notes" class="form-input" placeholder="למשל: קבוצת בישול בפייסבוק" />
              </div>
              <button type="submit" class="btn-action">צור קוד ✨</button>
            </div>
          </form>
        </div>

        <div class="card responsive-cards">
          <div class="card-head">
            <h2 class="card-title">קודי הטבה קיימים</h2>
            <button class="btn-action btn-secondary btn-sm" onclick="loadPromoCodes()">רענן רשימה 🔄</button>
          </div>
          <div class="table-container">
            <table class="admin-table">
              <thead>
                <tr>
                  <th>קוד</th>
                  <th>סוג</th>
                  <th>שימושים / מגבלה</th>
                  <th>סטטוס</th>
                  <th>הערות</th>
                  <th>נוצר בתאריך</th>
                  <th>פעולות</th>
                </tr>
              </thead>
              <tbody id="promo-table-body">
                <tr><td colspan="7" style="text-align: center; color: var(--adm-muted);">טוען קודי הטבה...</td></tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <!-- View 3: Users & VIP Whitelist -->
      <div id="view-users" class="view-content" style="display: none;">
        <div class="card">
          <div class="card-head">
            <h2 class="card-title">👑 הוספת כתובת מייל ל-VIP Whitelist</h2>
          </div>
          <p class="card-desc">
            משתמש שכתובת המייל שלו מופיעה ברשימה זו יקבל מיידית מעמד <strong>Chef Pro לכל החיים</strong> ללא הגבלות, ללא צורך בהזנת קוד הטבה.
          </p>
          <form onsubmit="handleAddVipEmail(event)">
            <div class="form-grid">
              <div class="form-group">
                <label class="form-label" for="vip-email">כתובת אימייל</label>
                <input type="email" id="vip-email" class="form-input" placeholder="user@gmail.com" dir="ltr" required />
              </div>
              <div class="form-group">
                <label class="form-label" for="vip-notes">הערה / שיוך</label>
                <input type="text" id="vip-notes" class="form-input" placeholder="למשל: אמא, שף אורח" />
              </div>
              <button type="submit" class="btn-action">הוסף ל-VIP 🌟</button>
            </div>
          </form>
        </div>

        <div class="card responsive-cards">
          <div class="card-head">
            <h2 class="card-title">רשימת VIP Whitelist</h2>
            <button class="btn-action btn-secondary btn-sm" onclick="loadVipEmails()">רענן 🔄</button>
          </div>
          <div class="table-container">
            <table class="admin-table">
              <thead>
                <tr>
                  <th>אימייל</th>
                  <th>שיוך</th>
                  <th>הערות</th>
                  <th>תאריך הוספה</th>
                  <th>פעולות</th>
                </tr>
              </thead>
              <tbody id="vip-table-body">
                <tr><td colspan="5" style="text-align: center; color: var(--adm-muted);">טוען רשימת VIP...</td></tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
              <h2 class="card-title">👥 משתמשים במערכת</h2>
              <span class="status-badge info" id="users-total-badge">0 משתמשים</span>
            </div>
            <button class="btn-action btn-secondary btn-sm" onclick="loadUsers()">רענן 🔄</button>
          </div>

          <div class="users-toolbar">
            <div class="users-search-wrap">
              <input type="search" id="users-search-input" class="form-input" placeholder="חיפוש לפי שם, אימייל או מזהה..." oninput="handleUsersSearchInput(this.value)" />
            </div>
            <div class="filter-pills" role="group" aria-label="סינון משתמשים">
              <button type="button" class="filter-pill active" data-user-filter="all" onclick="setUsersFilter('all')">הכל</button>
              <button type="button" class="filter-pill" data-user-filter="registered" onclick="setUsersFilter('registered')">רשומים (Google)</button>
              <button type="button" class="filter-pill" data-user-filter="guest" onclick="setUsersFilter('guest')">אורחים</button>
              <button type="button" class="filter-pill" data-user-filter="pro" onclick="setUsersFilter('pro')">VIP / Pro</button>
            </div>
          </div>

          <div class="table-container users-desktop-table">
            <table class="admin-table">
              <thead>
                <tr>
                  <th>שם / מזהה</th>
                  <th>אימייל</th>
                  <th>סוג</th>
                  <th>סטטוס Pro</th>
                  <th>סוג מנוי</th>
                  <th>הצטרפות</th>
                  <th>פעולות</th>
                </tr>
              </thead>
              <tbody id="users-table-body">
                <tr><td colspan="7" style="text-align: center; color: var(--adm-muted);">טוען משתמשים...</td></tr>
              </tbody>
            </table>
          </div>

          <div id="users-mobile-cards" class="users-mobile-list" aria-live="polite"></div>

          <div id="users-pagination" class="pagination-bar">
            <span class="pagination-info" id="users-page-info">עמוד 1 מתוך 1</span>
            <div class="pagination-controls">
              <button type="button" id="users-prev-btn" class="btn-action btn-secondary btn-sm" onclick="changeUsersPage(-1)" disabled>הקודם</button>
              <button type="button" id="users-next-btn" class="btn-action btn-secondary btn-sm" onclick="changeUsersPage(1)" disabled>הבא</button>
            </div>
          </div>
        </div>
      </div>

      <!-- View 4: Viral Trends / Discovery -->
      <div id="view-trends" class="view-content" style="display: none;">
        <div class="card">
          <div class="card-head">
            <h2 class="card-title">🔥 הוספת מתכון ויראלי לגילוי</h2>
          </div>
          <p class="card-desc">
            הזן קישור מכל מקור (אינסטגרם, טיקטוק, פייסבוק, אתר אינטרנט). השרת יחלץ את המתכון ויפרסם אותו מיד לכל המשתמשים בטאב הגילוי (Discovery Feed).
          </p>
          <form onsubmit="handlePublishTrend(event)">
            <div class="trend-publish-grid">
              <div class="form-group">
                <label class="form-label" for="trend-url">כתובת URL של המתכון</label>
                <input type="url" id="trend-url" class="form-input" dir="ltr" placeholder="https://www.instagram.com/reel/... או https://tiktok.com/@..." required />
              </div>
              <button type="submit" id="btn-publish-trend" class="btn-action">חלץ ופרסם לגילוי ✨</button>
            </div>
          </form>
        </div>

        <div class="card">
          <div class="card-head">
            <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
              <h2 class="card-title">📋 מתכונים שפורסמו לטאב הגילוי</h2>
              <span class="status-badge neutral" id="trends-count-badge">0 מתכונים</span>
            </div>
            <button type="button" class="btn-action btn-secondary btn-sm" onclick="loadPublishedTrends()">רענן 🔄</button>
          </div>
          <div id="published-trends-list" class="discover-list">
            <div style="color: var(--adm-muted); font-size: 0.86rem;">טוען מתכונים מפורסמים...</div>
          </div>
        </div>
      </div>

      <!-- View 5: Growth, Supermarkets & Catalog Auto-Mapping -->
      <div id="view-growth" class="view-content" style="display: none;">

        <!-- Collapsible Guided Explanation Box -->
        <div class="guide-box" id="growth-guide-box">
          <button type="button" class="guide-box-toggle" id="growth-guide-toggle" aria-expanded="true" aria-controls="growth-guide-body" onclick="toggleGrowthGuide()">
            <span>💡 איך עובד מודל ההפניות לרשתות המזון ומיפוי המוצרים?</span>
            <span class="guide-box-chevron" aria-hidden="true">▲</span>
          </button>
          <div class="guide-box-body" id="growth-guide-body">
            כאשר משתמשים צופים במתכונים משותפים, המערכת מציגה כפתור "קנה מצרכים". כדי להבטיח אמינות מוחלטת, כל רשת עוברת תהליך אימות תלת-שלבי:
            <div class="guide-steps">
              <div class="guide-step">
                <div class="guide-step-title">1. מושבתת (Disabled)</div>
                רשת חדשה מתחילה תמיד כמושבתת ולא מופיעה למשתמשים.
              </div>
              <div class="guide-step">
                <div class="guide-step-title">2. בדיקת קישורים (Sample Check)</div>
                המערכת בודקת 3 חיפושים לדוגמה בחנות הרשת לוודא שאין חסימה.
              </div>
              <div class="guide-step">
                <div class="guide-step-title">3. הפניות בלבד (Referral Only)</div>
                מופעלת ומפנה ישירות לחיפוש בחנות הרשת ללא שותפות מסחרית פעילה.
              </div>
            </div>
          </div>
        </div>

        <!-- Funnel Stats (Unified Compact Stat Strip) -->
        <div class="card">
          <div class="card-head">
            <h2 class="card-title">📊 משפך צמיחה והפניות</h2>
            <div class="actions-row">
              <button id="btn-global-kill" class="btn-action btn-secondary btn-sm" onclick="toggleGlobalKillSwitch()">⏸️ מתג השבתה גלובלי</button>
              <button class="btn-action btn-secondary btn-sm" onclick="loadGrowthOverview()">רענן 🔄</button>
            </div>
          </div>
          <div class="admin-stat-strip" style="margin-bottom: 0;">
            <div class="admin-stat-item">
              <div class="admin-stat-icon" aria-hidden="true">🔗</div>
              <div class="admin-stat-body">
                <span class="admin-stat-value" id="g-shares">0</span>
                <span class="admin-stat-label">קישורי שיתוף</span>
              </div>
            </div>
            <div class="admin-stat-item">
              <div class="admin-stat-icon" aria-hidden="true">👁️</div>
              <div class="admin-stat-body">
                <span class="admin-stat-value" id="g-views">0</span>
                <span class="admin-stat-label">צפיות אנושיות</span>
              </div>
            </div>
            <div class="admin-stat-item">
              <div class="admin-stat-icon" aria-hidden="true">💾</div>
              <div class="admin-stat-body">
                <span class="admin-stat-value" id="g-saves">0</span>
                <span class="admin-stat-label">שמירות מתכון</span>
              </div>
            </div>
            <div class="admin-stat-item">
              <div class="admin-stat-icon" aria-hidden="true">📝</div>
              <div class="admin-stat-body">
                <span class="admin-stat-value" id="g-signups">0/0</span>
                <span class="admin-stat-label">הרשמות</span>
              </div>
            </div>
            <div class="admin-stat-item">
              <div class="admin-stat-icon" aria-hidden="true">🛒</div>
              <div class="admin-stat-body">
                <span class="admin-stat-value" id="g-redirects">0</span>
                <span class="admin-stat-label">הפניות לחנויות</span>
              </div>
            </div>
          </div>
        </div>

        <!-- Automated Supermarket Catalogs & Price Lists -->
        <div class="card responsive-cards">
          <div class="card-head">
            <div>
              <h2 class="card-title">🏬 מחירוני רשתות מזון (שקיפות מחירים)</h2>
              <p class="card-desc" style="margin-bottom: 0;">
                ייבוא אוטומטי של קובצי מחירון רשמיים (<span class="ltr-island">PriceFull</span>) והזנת קטלוג המוצרים למיפוי מצרכים.
              </p>
            </div>
            <button class="btn-action btn-secondary btn-sm" onclick="loadCatalogStatus()">רענן סטטוס 🔄</button>
          </div>
          <div class="table-container">
            <table class="admin-table">
              <thead>
                <tr>
                  <th>רשת מזון</th>
                  <th>מזהה רשת</th>
                  <th>סניף מועדף</th>
                  <th>סטטוס וסנכרון אחרון</th>
                  <th>מוצרים שנקלטו</th>
                  <th>פעולות</th>
                </tr>
              </thead>
              <tbody id="catalogs-table-body">
                <tr><td colspan="6" style="text-align: center; color: var(--adm-muted);">טוען מחירוני רשתות...</td></tr>
              </tbody>
            </table>
          </div>
        </div>

        <!-- Auto-Mapping Suggestions Review Queue -->
        <div class="card responsive-cards">
          <div class="card-head">
            <div>
              <h2 class="card-title">🤖 תור הצעות למיפוי אוטומטי של מצרכים</h2>
              <p class="card-desc" style="margin-bottom: 0;">
                מצרכים שזוהו אוטומטית מקטלוגי הרשתות וממתינים לאישור מנהל (התאמות מעל 95% מאושרות אוטומטית).
              </p>
            </div>
            <div class="actions-row">
              <button class="btn-action btn-sm" onclick="approveAllSuggestions()">אשר הכל ⚡</button>
              <button class="btn-action btn-secondary btn-sm" onclick="loadMappingSuggestions()">רענן תור 🔄</button>
            </div>
          </div>
          <div class="table-container">
            <table class="admin-table">
              <thead>
                <tr>
                  <th>מצרך במתכון</th>
                  <th>רשת</th>
                  <th>מוצר מותאם בקטלוג</th>
                  <th>מחיר</th>
                  <th>רמת ביטחון</th>
                  <th>פעולות</th>
                </tr>
              </thead>
              <tbody id="suggestions-table-body">
                <tr><td colspan="6" style="text-align: center; color: var(--adm-muted);">אין הצעות ממתינות כרגע 🎉</td></tr>
              </tbody>
            </table>
          </div>
        </div>

        <!-- Merchants Management Table -->
        <div class="card responsive-cards">
          <div class="card-head">
            <h2 class="card-title">🛒 רשתות מזון נתמכות</h2>
          </div>
          <div class="table-container">
            <table class="admin-table">
              <thead>
                <tr>
                  <th>רשת</th>
                  <th>סטטוס תצוגה</th>
                  <th>מתג השבתה</th>
                  <th>בדיקות קישור</th>
                  <th>פעולות</th>
                </tr>
              </thead>
              <tbody id="merchants-table-body">
                <tr><td colspan="5" style="text-align: center; color: var(--adm-muted);">טוען רשימת רשתות...</td></tr>
              </tbody>
            </table>
          </div>
        </div>

        <!-- Manual SKU Mapping Override Layer -->
        <div class="card">
          <div class="card-head">
            <h2 class="card-title">✍️ מיפוי ידני ודריסת מצרכים (Manual Override)</h2>
          </div>
          <p class="card-desc">
            הגדרת מיפוי ידני קבוע עבור מצרך ספציפי. מיפוי ידני "נעול" מונע דריסה על ידי אלגוריתם המיפוי האוטומטי.
          </p>
          <form onsubmit="handleAddSkuMapping(event)">
            <div class="form-grid">
              <div class="form-group">
                <label class="form-label" for="sku-ingredient">מצרך מנורמל</label>
                <input type="text" id="sku-ingredient" class="form-input" placeholder="למשל: שמן זית" required />
              </div>
              <div class="form-group">
                <label class="form-label" for="sku-merchant">רשת מזון</label>
                <select id="sku-merchant" class="form-select">
                  <option value="shufersal">שופרסל אונליין</option>
                  <option value="rami_levy">רמי לוי באינטרנט</option>
                  <option value="hazi_hinam">חצי חינם</option>
                </select>
              </div>
              <div class="form-group">
                <label class="form-label" for="sku-code">מק״ט / קוד מוצר (SKU)</label>
                <input type="text" id="sku-code" class="form-input" dir="ltr" placeholder="7290000000000" required />
              </div>
              <div class="form-group">
                <label class="form-label" for="sku-product-name">שם מוצר מלא</label>
                <input type="text" id="sku-product-name" class="form-input" placeholder="שמן זית כתית מעולה 750 מ״ל" required />
              </div>
              <div class="form-group">
                <label class="form-label" for="sku-url">כתובת מוצר (HTTPS)</label>
                <input type="url" id="sku-url" class="form-input" dir="ltr" placeholder="https://www.shufersal.co.il/..." required />
              </div>
              <button type="submit" class="btn-action">שמור מיפוי ידני 💾</button>
            </div>
          </form>

          <div class="responsive-cards" style="margin-top: 18px;">
            <div class="table-container">
              <table class="admin-table">
                <thead>
                  <tr>
                    <th>מצרך</th>
                    <th>חנות</th>
                    <th>מוצר ומק״ט</th>
                    <th>מקור</th>
                    <th>תאריך עדכון</th>
                    <th>פעולות</th>
                  </tr>
                </thead>
                <tbody id="sku-table-body">
                  <tr><td colspan="6" style="text-align: center; color: var(--adm-muted);">אין מיפויים ידניים</td></tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <!-- Takedowns Reports -->
        <div class="card responsive-cards">
          <div class="card-head">
            <h2 class="card-title">🚩 דיווחים על תכנים (Takedowns)</h2>
          </div>
          <div class="table-container">
            <table class="admin-table">
              <thead>
                <tr>
                  <th>מזהה שיתוף</th>
                  <th>סיבה</th>
                  <th>פרטים</th>
                  <th>סטטוס</th>
                  <th>פעולות</th>
                </tr>
              </thead>
              <tbody id="reports-table-body">
                <tr><td colspan="5" style="text-align: center; color: var(--adm-muted);">אין דיווחים פתוחים 🎉</td></tr>
              </tbody>
            </table>
          </div>
        </div>

        <!-- Audit Log -->
        <div class="card">
          <div class="card-head">
            <h2 class="card-title">📜 יומן שינויים והפניות אחרונות</h2>
          </div>
          <div id="growth-audit-list" style="font-size: 0.85rem; color: var(--adm-muted); line-height: 1.6;">טוען...</div>
        </div>

      </div>

      <!-- TAB 6: CURATED RECIPES & COLLECTIONS -->
      <div id="view-curated" class="view-content" style="display: none;">
        <!-- Owner Branding Card -->
        <div class="card">
          <div class="card-head">
            <h2 class="card-title">🏷️ מיתוג "מהמטבח של הבעלים"</h2>
          </div>
          <div class="form-grid" style="margin-bottom: 14px;">
            <div class="form-group">
              <label class="form-label" for="curated-owner-name">שם הבעלים</label>
              <input id="curated-owner-name" class="form-input" placeholder="למשל: ישי" />
            </div>
            <div class="form-group">
              <label class="form-label" for="curated-owner-logo">טקסט כותרת</label>
              <input id="curated-owner-logo" class="form-input" placeholder="למשל: מהמטבח של ישי" />
            </div>
            <div class="form-group">
              <label class="form-label" for="curated-owner-emoji">אייקון / אימוג׳י</label>
              <input id="curated-owner-emoji" class="form-input" placeholder="למשל: 👨‍🍳" />
            </div>
          </div>
          <div class="actions-row">
            <button type="button" class="btn-action" onclick="saveCuratedOwnerSettings()">💾 שמור מיתוג</button>
            <button type="button" id="admin-reset-guide-btn" class="btn-action btn-secondary" onclick="resetWelcomeGuideForMe()">🔄 איפוס מדריך פתיחה</button>
          </div>
        </div>

        <!-- Curated Collections Management -->
        <div class="card">
          <div class="card-head">
            <h2 class="card-title">🗂️ קבוצות מתכונים (Collections)</h2>
            <div class="actions-row">
              <button type="button" class="btn-action btn-sm" onclick="openCuratedCollectionEditor()">➕ קבוצה חדשה</button>
              <button type="button" class="btn-action btn-secondary btn-sm" onclick="publishAllCuratedCollections()">✅ פרסם הכל</button>
            </div>
          </div>
          <div id="admin-curated-collections-list" style="display: flex; flex-direction: column; gap: 10px;">טוען קבוצות...</div>
        </div>

        <!-- Curated Recipes Management -->
        <div class="card">
          <div class="card-head">
            <h2 class="card-title">📖 מתכוני הבעלים (Curated Recipes)</h2>
            <button type="button" class="btn-action btn-secondary btn-sm" onclick="toggleBulkImportPanel()">📥 ייבוא JSON מרוכז</button>
          </div>
          <div id="admin-bulk-import-panel" style="display: none; background: var(--adm-surface-2); border: 1px solid var(--adm-border); border-radius: 12px; padding: 14px; margin: 12px 0;">
            <p style="font-size: 0.84rem; color: var(--adm-muted); margin-bottom: 8px;">הדבק מערך JSON של מתכונים (פורמט StructuredRecipe). ניתן להריץ תצוגה מקדימה ובדיקת שגיאות לפני הייבוא.</p>
            <textarea id="admin-bulk-json-input" rows="5" class="form-input" style="width: 100%; font-family: monospace; direction: ltr; margin-bottom: 10px;" placeholder='[{"title": "...", "ingredients": [...], "instructions": [...]}]'></textarea>
            <div class="actions-row">
              <button type="button" class="btn-action btn-secondary btn-sm" onclick="runCuratedBulkImport(true)">🔎 תצוגה מקדימה ואימות</button>
              <button type="button" class="btn-action btn-sm" onclick="runCuratedBulkImport(false)">📥 ייבא מתכונים תקינים</button>
            </div>
            <div id="admin-bulk-import-report" style="margin-top: 10px; font-size: 0.84rem;"></div>
          </div>
          <div id="admin-curated-recipes-list" style="display: flex; flex-direction: column; gap: 10px;">טוען מתכונים...</div>
        </div>
      </div>

    </div>
  </div>

  <!-- Mobile Bottom Navigation -->
  <nav class="mobile-bottom-nav" aria-label="ניווט תחתון">
    <button class="bottom-nav-item active" data-tab="overview" onclick="switchTab('overview')">
      <span class="bottom-nav-icon">📊</span>
      <span>סקירה</span>
    </button>
    <button class="bottom-nav-item" data-tab="promos" onclick="switchTab('promos')">
      <span class="bottom-nav-icon">🎁</span>
      <span>קופונים</span>
    </button>
    <button class="bottom-nav-item" data-tab="users" onclick="switchTab('users')">
      <span class="bottom-nav-icon">👥</span>
      <span>משתמשים</span>
    </button>
    <button class="bottom-nav-item" data-tab="trends" onclick="switchTab('trends')">
      <span class="bottom-nav-icon">🔥</span>
      <span>גילוי</span>
    </button>
    <button class="bottom-nav-item" data-tab="growth" onclick="switchTab('growth')">
      <span class="bottom-nav-icon">🛒</span>
      <span>רשתות</span>
    </button>
    <button class="bottom-nav-item" data-tab="curated" onclick="switchTab('curated')">
      <span class="bottom-nav-icon">👨‍🍳</span>
      <span>קבוצות</span>
    </button>
  </nav>

  <!-- Interactive Modal System (Closed by default with display:none and aria-hidden="true") -->
  <div id="modal-container" class="modal-overlay" style="display:none" aria-hidden="true" role="dialog" aria-modal="true" aria-labelledby="modal-title">
    <div class="modal-card">
      <h3 id="modal-title" class="modal-title">כותרת מודאל</h3>
      <p id="modal-desc" class="modal-desc">תוכן מודאל</p>
      <div id="modal-body"></div>
      <div class="modal-actions">
        <button id="modal-btn-cancel" type="button" class="btn-action btn-secondary" onclick="closeModal()">ביטול</button>
        <button id="modal-btn-confirm" type="button" class="btn-action">אישור</button>
      </div>
    </div>
  </div>

  <!-- Toast Element -->
  <div id="admin-toast" role="status" aria-live="polite"></div>

  <script>
    let adminToken = localStorage.getItem('myrecipes_admin_token') || '';
    let currentGlobalKillSwitch = false;

    // Users tab state (paging, search & filter)
    let usersPage = 1;
    const usersPageSize = 50;
    let usersTotalPages = 1;
    let usersSearch = '';
    let usersFilter = 'all';
    let usersSearchTimer = null;

    // Canonical neutral cooking-icon placeholder SVG (matches public/neutral-placeholder.js)
    const ADMIN_RAW_NEUTRAL_PLACEHOLDER_SVG =
      "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 400 300' width='100%' height='100%' role='img' aria-label='Recipe placeholder'>" +
      "<defs>" +
      "<linearGradient id='npBg' x1='0%' y1='0%' x2='100%' y2='100%'>" +
      "<stop offset='0%' stop-color='#f4f7f5'/>" +
      "<stop offset='100%' stop-color='#e6ede9'/>" +
      "</linearGradient>" +
      "</defs>" +
      "<rect width='400' height='300' fill='url(#npBg)'/>" +
      "<circle cx='200' cy='144' r='58' fill='#ffffff' fill-opacity='0.82' stroke='#d3dfd8' stroke-width='2'/>" +
      "<g fill='none' stroke='#5b7065' stroke-width='4' stroke-linecap='round' stroke-linejoin='round'>" +
      "<path d='M174 148c-10 0-16-7-16-15 0-8 6-14 14-15 3-11 14-18 28-18s25 7 28 18c8 1 14 7 14 15 0 8-6 15-16 15'/>" +
      "<path d='M174 148v22a4 4 0 0 0 4 4h44a4 4 0 0 0 4-4v-22'/>" +
      "<line x1='174' y1='162' x2='226' y2='162'/>" +
      "<line x1='190' y1='134' x2='190' y2='148'/>" +
      "<line x1='200' y1='130' x2='200' y2='148'/>" +
      "<line x1='210' y1='134' x2='210' y2='148'/>" +
      "</g>" +
      "</svg>";

    const ADMIN_NEUTRAL_PLACEHOLDER_SVG =
      'data:image/svg+xml;utf8,' + encodeURIComponent(ADMIN_RAW_NEUTRAL_PLACEHOLDER_SVG);
    window.ADMIN_NEUTRAL_PLACEHOLDER_SVG = ADMIN_NEUTRAL_PLACEHOLDER_SVG;

    // Dark-mode neutral cooking-icon placeholder SVG (driven strictly by .dark-theme)
    const ADMIN_RAW_NEUTRAL_PLACEHOLDER_SVG_DARK =
      "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 400 300' width='100%' height='100%' role='img' aria-label='Recipe placeholder'>" +
      "<defs>" +
      "<linearGradient id='npBgDark' x1='0%' y1='0%' x2='100%' y2='100%'>" +
      "<stop offset='0%' stop-color='#1e293b'/>" +
      "<stop offset='100%' stop-color='#0f172a'/>" +
      "</linearGradient>" +
      "</defs>" +
      "<rect width='400' height='300' fill='url(#npBgDark)'/>" +
      "<circle cx='200' cy='144' r='58' fill='#334155' fill-opacity='0.64' stroke='#475569' stroke-width='2'/>" +
      "<g fill='none' stroke='#94a3b8' stroke-width='4' stroke-linecap='round' stroke-linejoin='round'>" +
      "<path d='M174 148c-10 0-16-7-16-15 0-8 6-14 14-15 3-11 14-18 28-18s25 7 28 18c8 1 14 7 14 15 0 8-6 15-16 15'/>" +
      "<path d='M174 148v22a4 4 0 0 0 4 4h44a4 4 0 0 0 4-4v-22'/>" +
      "<line x1='174' y1='162' x2='226' y2='162'/>" +
      "<line x1='190' y1='134' x2='190' y2='148'/>" +
      "<line x1='200' y1='130' x2='200' y2='148'/>" +
      "<line x1='210' y1='134' x2='210' y2='148'/>" +
      "</g>" +
      "</svg>";

    const ADMIN_NEUTRAL_PLACEHOLDER_SVG_DARK =
      'data:image/svg+xml;utf8,' + encodeURIComponent(ADMIN_RAW_NEUTRAL_PLACEHOLDER_SVG_DARK);
    window.ADMIN_NEUTRAL_PLACEHOLDER_SVG_DARK = ADMIN_NEUTRAL_PLACEHOLDER_SVG_DARK;

    function getAdminNeutralPlaceholderSvg() {
      const isDark =
        (document.documentElement && document.documentElement.classList.contains('dark-theme')) ||
        (document.body && document.body.classList.contains('dark-theme'));
      return isDark ? ADMIN_NEUTRAL_PLACEHOLDER_SVG_DARK : ADMIN_NEUTRAL_PLACEHOLDER_SVG;
    }
    window.getAdminNeutralPlaceholderSvg = getAdminNeutralPlaceholderSvg;

    // Theme System Following App's my_recipes_theme
    function applyAdminThemeFromStorage() {
      let pref = 'light';
      try {
        pref = localStorage.getItem('my_recipes_theme') || 'light';
      } catch (_e) {}

      let resolved = 'light';
      if (pref === 'dark') {
        resolved = 'dark';
      } else if (pref === 'system') {
        resolved = (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
      } else {
        resolved = 'light';
      }

      const isDark = resolved === 'dark';
      document.documentElement.setAttribute('data-theme', resolved);
      document.documentElement.classList.toggle('dark-theme', isDark);
      if (document.body) {
        document.body.setAttribute('data-theme', resolved);
        document.body.classList.toggle('dark-theme', isDark);
      }

      const meta = document.getElementById('admin-theme-color') || document.querySelector('meta[name="theme-color"]');
      if (meta) {
        meta.setAttribute('content', isDark ? '#0f172a' : '#F5F2EA');
      }

      const placeholderSrc = getAdminNeutralPlaceholderSvg();
      document.querySelectorAll('img[data-placeholder="1"]').forEach(function (img) {
        if (img.getAttribute('src') !== placeholderSrc) {
          img.setAttribute('src', placeholderSrc);
        }
      });

      return resolved;
    }

    // Bind live theme synchronization events
    applyAdminThemeFromStorage();
    window.addEventListener('storage', function (e) {
      if (!e || !e.key || e.key === 'my_recipes_theme') {
        applyAdminThemeFromStorage();
      }
    });
    window.addEventListener('focus', applyAdminThemeFromStorage);
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) applyAdminThemeFromStorage();
    });
    if (window.matchMedia) {
      const mql = window.matchMedia('(prefers-color-scheme: dark)');
      if (typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', applyAdminThemeFromStorage);
      }
    }

    function esc(s) {
      return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
    }

    const ADMIN_STOCK_IMAGE_HOST_PATTERNS = [
      /(^|\\.)images\\.unsplash\\.com$/i,
      /(^|\\.)unsplash\\.com$/i,
      /(^|\\.)images\\.pexels\\.com$/i,
      /(^|\\.)pexels\\.com$/i,
      /(^|\\.)cdn\\.pixabay\\.com$/i,
      /(^|\\.)pixabay\\.com$/i,
    ];

    const ADMIN_LEGACY_FOOD_EMOJIS = [
      '🍰', '🥗', '🍝', '🍕', '🍔', '🍖', '🐟', '🥖', '🍳', '🍲', '🍽️', '🍽',
    ];

    const ADMIN_LEGACY_PLACEHOLDER_LABELS = [
      'מתכון ללא תמונה',
      'מתכון SousChef AI',
    ];

    function isAdminStockOrLegacyPlaceholderUrl(url) {
      if (typeof url !== 'string') return true;
      const trimmed = url.trim();
      if (!trimmed) return true;
      if (trimmed === ADMIN_NEUTRAL_PLACEHOLDER_SVG || trimmed === ADMIN_NEUTRAL_PLACEHOLDER_SVG_DARK) return false;
      if (/^data:image\\/(?:jpeg|jpg|png|webp|gif|avif);/i.test(trimmed)) return false;

      if (/^data:image\\/svg\\+xml/i.test(trimmed)) {
        let decoded = trimmed;
        try { decoded = decodeURIComponent(trimmed); } catch (_e) {}
        for (let i = 0; i < ADMIN_LEGACY_FOOD_EMOJIS.length; i++) {
          const emoji = ADMIN_LEGACY_FOOD_EMOJIS[i];
          if (trimmed.includes(emoji) || decoded.includes(emoji)) return true;
        }
        for (let i = 0; i < ADMIN_LEGACY_PLACEHOLDER_LABELS.length; i++) {
          const label = ADMIN_LEGACY_PLACEHOLDER_LABELS[i];
          if (trimmed.includes(label) || decoded.includes(label)) return true;
        }
        return false;
      }

      if (trimmed.startsWith('/api/v1/recipes/image-proxy')) return false;

      if (/^https?:\\/\\//i.test(trimmed)) {
        try {
          const hostname = new URL(trimmed).hostname.toLowerCase();
          return ADMIN_STOCK_IMAGE_HOST_PATTERNS.some(function (re) { return re.test(hostname); });
        } catch (_e) {
          return true;
        }
      }

      if (/(?:images\\.)?unsplash\\.com|(?:images\\.)?pexels\\.com|(?:cdn\\.)?pixabay\\.com/i.test(trimmed)) {
        return true;
      }

      return false;
    }

    function isAdminNeutralPlaceholderUrl(url) {
      if (isAdminStockOrLegacyPlaceholderUrl(url)) return true;
      const trimmed = String(url || '').trim();
      return trimmed === ADMIN_NEUTRAL_PLACEHOLDER_SVG || trimmed === ADMIN_NEUTRAL_PLACEHOLDER_SVG_DARK;
    }

    function resolveAdminRecipeThumb(url) {
      if (isAdminNeutralPlaceholderUrl(url)) {
        return getAdminNeutralPlaceholderSvg();
      }
      return String(url).trim();
    }

    function renderAdminRecipeThumb(url, className, altText) {
      const isPlaceholder = isAdminNeutralPlaceholderUrl(url);
      const src = isPlaceholder ? getAdminNeutralPlaceholderSvg() : String(url).trim();
      const placeholderAttr = isPlaceholder ? ' data-placeholder="1"' : '';
      return '<img class="' + esc(className || 'discover-thumb') + '" src="' + esc(src) + '" alt="' + esc(altText || '') + '"' + placeholderAttr + ' loading="lazy" onerror="this.onerror=null;this.dataset.placeholder=\\'1\\';this.src=getAdminNeutralPlaceholderSvg();" />';
    }

    function renderTechValue(value, extraClass) {
      const text = String(value ?? '-');
      const cls = 'tech-truncate' + (extraClass ? ' ' + extraClass : '');
      return '<span class="' + cls + '" dir="ltr" title="' + esc(text) + '" onclick="this.classList.toggle(\\'expanded\\')">' + esc(text) + '</span>';
    }

    function renderTapText(value) {
      const text = String(value ?? '-');
      return '<span class="text-truncate-tap" title="' + esc(text) + '" onclick="this.classList.toggle(\\'expanded\\')">' + esc(text) + '</span>';
    }

    function showToast(msg, isError) {
      const el = document.getElementById('admin-toast');
      el.textContent = msg;
      el.style.background = isError ? 'var(--adm-toast-error)' : 'var(--adm-toast-success)';
      el.style.display = 'block';
      setTimeout(() => { el.style.display = 'none'; }, 3500);
    }

    // Modal Helpers (manage display + aria-hidden for A11y)
    function openModal(title, desc, bodyHtml, onConfirm) {
      const overlay = document.getElementById('modal-container');
      document.getElementById('modal-title').textContent = title;
      document.getElementById('modal-desc').textContent = desc;
      document.getElementById('modal-body').innerHTML = bodyHtml || '';
      const confirmBtn = document.getElementById('modal-btn-confirm');
      confirmBtn.onclick = async () => {
        if (onConfirm) await onConfirm();
        closeModal();
      };
      overlay.style.display = 'flex';
      overlay.setAttribute('aria-hidden', 'false');
      overlay.classList.add('active');
    }

    function closeModal() {
      const overlay = document.getElementById('modal-container');
      if (!overlay) return;
      overlay.classList.remove('active');
      overlay.setAttribute('aria-hidden', 'true');
      overlay.style.display = 'none';
    }

    // Collapsible Growth Explainer (collapsed by default after first view)
    function initGrowthGuideState() {
      const box = document.getElementById('growth-guide-box');
      const btn = document.getElementById('growth-guide-toggle');
      if (!box || !btn) return;
      try {
        const seen = localStorage.getItem('admin_growth_guide_seen');
        const explicitOpen = localStorage.getItem('admin_growth_guide_open');
        let shouldCollapse = false;
        if (explicitOpen === '0') {
          shouldCollapse = true;
        } else if (explicitOpen === '1') {
          shouldCollapse = false;
        } else if (seen === '1') {
          shouldCollapse = true;
        } else {
          shouldCollapse = false;
          localStorage.setItem('admin_growth_guide_seen', '1');
        }
        box.classList.toggle('collapsed', shouldCollapse);
        btn.setAttribute('aria-expanded', shouldCollapse ? 'false' : 'true');
      } catch (_e) {}
    }

    function toggleGrowthGuide() {
      const box = document.getElementById('growth-guide-box');
      const btn = document.getElementById('growth-guide-toggle');
      if (!box || !btn) return;
      const isNowCollapsed = box.classList.toggle('collapsed');
      btn.setAttribute('aria-expanded', isNowCollapsed ? 'false' : 'true');
      try {
        localStorage.setItem('admin_growth_guide_seen', '1');
        localStorage.setItem('admin_growth_guide_open', isNowCollapsed ? '0' : '1');
      } catch (_e) {}
    }

    // App Navigation
    const TAB_HEADINGS = {
      overview: 'סקירה כללית',
      promos: 'קודי הטבה וקופונים',
      users: 'משתמשים ו-VIP Whitelist',
      trends: 'גילוי מתכונים ויראליים',
      growth: 'צמיחה, רשתות ומיפוי מוצרים',
      curated: 'מתכוני הבעלים וקבוצות'
    };

    function switchTab(tabKey) {
      if (!TAB_HEADINGS[tabKey]) tabKey = 'overview';

      const headingEl = document.getElementById('top-bar-heading');
      if (headingEl) {
        headingEl.textContent = TAB_HEADINGS[tabKey] || 'לוח בקרה';
        headingEl.setAttribute('title', TAB_HEADINGS[tabKey] || 'לוח בקרה');
      }

      document.querySelectorAll('.app-sidebar .nav-item').forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-tab') === tabKey);
      });

      document.querySelectorAll('.mobile-bottom-nav .bottom-nav-item').forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-tab') === tabKey);
      });

      ['overview', 'promos', 'users', 'trends', 'growth', 'curated'].forEach(k => {
        const el = document.getElementById('view-' + k);
        if (el) el.style.display = k === tabKey ? 'block' : 'none';
      });

      if (tabKey === 'promos') loadPromoCodes();
      if (tabKey === 'users') { loadVipEmails(); loadUsers(); }
      if (tabKey === 'trends') { loadPublishedTrends(); }
      if (tabKey === 'growth') { initGrowthGuideState(); loadGrowthOverview(); loadCatalogStatus(); loadMappingSuggestions(); }
      if (tabKey === 'curated') { loadCuratedAdminAll(); }
    }

    // --- Curated Recipes & Collections Admin Controller ---
    let adminCuratedCollections = [];
    let adminCuratedRecipes = [];

    function toggleCuratedRowMenu(btn) {
      const row = btn && btn.closest('.curated-row');
      if (!row) return;
      const isOpen = row.classList.toggle('menu-open');
      btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    }

    async function loadCuratedAdminAll() {
      try {
        const [setRes, colRes, recRes] = await Promise.all([
          adminFetch('/api/v1/admin/curated/settings'),
          adminFetch('/api/v1/admin/curated/collections'),
          adminFetch('/api/v1/admin/curated/recipes')
        ]);
        if (setRes.ok) {
          const { settings } = await setRes.json();
          if (settings) {
            const n = document.getElementById('curated-owner-name');
            const l = document.getElementById('curated-owner-logo');
            const e = document.getElementById('curated-owner-emoji');
            if (n) n.value = settings.ownerName || '';
            if (l) l.value = settings.ownerLogoText || '';
            if (e) e.value = settings.ownerBadgeEmoji || '👨‍🍳';
          }
        }
        if (colRes.ok) {
          const data = await colRes.json();
          adminCuratedCollections = Array.isArray(data.collections) ? data.collections : [];
          renderAdminCuratedCollections();
        }
        if (recRes.ok) {
          const data = await recRes.json();
          adminCuratedRecipes = Array.isArray(data.recipes) ? data.recipes : [];
          renderAdminCuratedRecipes();
        }
      } catch (err) {
        showToast('שגיאה בטעינת מתכוני הבעלים וקבוצות', true);
      }
    }

    async function saveCuratedOwnerSettings() {
      const ownerName = document.getElementById('curated-owner-name')?.value || '';
      const ownerLogoText = document.getElementById('curated-owner-logo')?.value || '';
      const ownerBadgeEmoji = document.getElementById('curated-owner-emoji')?.value || '👨‍🍳';
      const res = await adminFetch('/api/v1/admin/curated/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ownerName, ownerLogoText, ownerBadgeEmoji })
      });
      if (res.ok) showToast('הגדרות המיתוג נשמרו בהצלחה');
      else showToast('שגיאה בשמירת המיתוג', true);
    }

    function resetWelcomeGuideForMe() {
      try {
        localStorage.removeItem('recipes_welcome_guide_v1');
        localStorage.removeItem('recipes_quest_v2');
        localStorage.removeItem('my_recipes_onboarding_v210');
        showToast('מדריך הפתיחה אופס מקומית! פתח את /app כדי לראות אותו מההתחלה.');
      } catch (e) {
        showToast('שגיאה באיפוס מקומי', true);
      }
    }

    function renderAdminCuratedCollections() {
      const container = document.getElementById('admin-curated-collections-list');
      if (!container) return;
      if (adminCuratedCollections.length === 0) {
        container.innerHTML = '<div style="color:var(--adm-muted);">אין קבוצות עדיין.</div>';
        return;
      }
      container.innerHTML = adminCuratedCollections.map((c, idx) => \`
        <div class="curated-row">
          <div class="curated-row-main">
            <span class="curated-row-icon" style="background:\${esc(c.colorGradient || 'var(--adm-surface-2)')};">\${esc(c.icon || '🍽️')}</span>
            <div class="curated-row-info">
              <div class="curated-row-title-line">
                <span class="curated-row-title" title="\${esc(c.name)}">\${esc(c.name)}</span>
                <span class="status-badge \${c.published ? 'active' : 'warning'}">\${c.published ? 'מפורסם' : 'טיוטה'}</span>
              </div>
              <div class="curated-row-sub" title="\${esc(c.subtitle || '')}">\${esc(c.subtitle || 'ללא תיאור')} • \${c.recipeCount || 0} מתכונים</div>
            </div>
          </div>
          <button type="button" class="row-menu-btn" aria-label="פעולות קבוצה" aria-expanded="false" onclick="toggleCuratedRowMenu(this)">⋮</button>
          <div class="curated-row-actions">
            <button type="button" class="btn-action btn-secondary btn-icon" title="העלה למעלה" aria-label="העלה למעלה" onclick="moveCuratedCollection(\${idx}, -1)" \${idx === 0 ? 'disabled' : ''}>⬆️</button>
            <button type="button" class="btn-action btn-secondary btn-icon" title="הורד למטה" aria-label="הורד למטה" onclick="moveCuratedCollection(\${idx}, 1)" \${idx === adminCuratedCollections.length - 1 ? 'disabled' : ''}>⬇️</button>
            <button type="button" class="btn-action btn-secondary btn-sm" onclick="toggleCuratedCollectionPublish('\${esc(c.id)}', \${!c.published})">\${c.published ? 'הסתר' : 'פרסם'}</button>
            <button type="button" class="btn-action btn-secondary btn-icon" title="ערוך קבוצה" aria-label="ערוך קבוצה" onclick="openCuratedCollectionEditor('\${esc(c.id)}')">✏️</button>
            <button type="button" class="btn-action btn-secondary btn-icon btn-danger-text" title="מחק קבוצה" aria-label="מחק קבוצה" onclick="deleteCuratedCollection('\${esc(c.id)}')">🗑️</button>
          </div>
        </div>
      \`).join('');
    }

    async function moveCuratedCollection(idx, delta) {
      const target = idx + delta;
      if (target < 0 || target >= adminCuratedCollections.length) return;
      const arr = [...adminCuratedCollections];
      const [moved] = arr.splice(idx, 1);
      arr.splice(target, 0, moved);
      adminCuratedCollections = arr;
      renderAdminCuratedCollections();
      await adminFetch('/api/v1/admin/curated/collections/reorder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderedIds: arr.map(c => c.id) })
      });
    }

    async function toggleCuratedCollectionPublish(id, published) {
      const res = await adminFetch('/api/v1/admin/curated/collections/' + encodeURIComponent(id), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ published })
      });
      if (res.ok) { showToast(published ? 'הקבוצה פורסמה!' : 'הקבוצה הוסתרה'); loadCuratedAdminAll(); }
    }

    async function publishAllCuratedCollections() {
      const res = await adminFetch('/api/v1/admin/curated/collections/publish-all', { method: 'POST' });
      if (res.ok) { showToast('כל הקבוצות פורסמו בהצלחה!'); loadCuratedAdminAll(); }
    }

    async function deleteCuratedCollection(id) {
      const res = await adminFetch('/api/v1/admin/curated/collections/' + encodeURIComponent(id), { method: 'DELETE' });
      if (res.ok) { showToast('הקבוצה נמחקה (המתכונים נשמרו)'); loadCuratedAdminAll(); }
    }

    function openCuratedCollectionEditor(colId) {
      const existing = colId ? adminCuratedCollections.find(c => c.id === colId) : null;
      const assignedSet = new Set(existing?.recipeIds || []);
      const recipeCheckboxes = adminCuratedRecipes.map(r => \`
        <label style="display:flex; align-items:center; gap:8px; font-size:0.84rem; margin-bottom:4px; color:var(--adm-text);">
          <input type="checkbox" class="col-assign-rec-cb" value="\${esc(r.id)}" \${assignedSet.has(r.id) ? 'checked' : ''} />
          <span>\${esc(r.recipePayload?.title || r.slug)}</span>
        </label>
      \`).join('');
      const bodyHtml = \`
        <div style="display:flex; flex-direction:column; gap:10px;">
          <div class="form-group">
            <label class="form-label" for="edit-col-name">שם הקבוצה</label>
            <input id="edit-col-name" class="form-input" placeholder="שם הקבוצה" value="\${esc(existing?.name || '')}" />
          </div>
          <div class="form-group">
            <label class="form-label" for="edit-col-subtitle">כותרת משנה</label>
            <input id="edit-col-subtitle" class="form-input" placeholder="כותרת משנה (עד 40 תווים)" value="\${esc(existing?.subtitle || '')}" />
          </div>
          <div class="form-group">
            <label class="form-label" for="edit-col-icon">אייקון / אימוג׳י</label>
            <input id="edit-col-icon" class="form-input" placeholder="למשל 🔥" value="\${esc(existing?.icon || '🍽️')}" />
          </div>
          <div class="form-group">
            <label class="form-label" for="edit-col-gradient">צבע / גרדיאנט CSS</label>
            <input id="edit-col-gradient" class="form-input" dir="ltr" placeholder="linear-gradient(...)" value="\${esc(existing?.colorGradient || 'linear-gradient(135deg, #5E7259 0%, #4A5D46 100%)')}" />
          </div>
          <div class="form-group">
            <label class="form-label" for="edit-col-cover">קישור תמונת שער (אופציונלי)</label>
            <input id="edit-col-cover" class="form-input" dir="ltr" placeholder="https://..." value="\${esc(existing?.coverImage || '')}" />
          </div>
          \${adminCuratedRecipes.length > 0 ? '<div style="max-height:160px; overflow-y:auto; border:1px solid var(--adm-border); border-radius:10px; padding:8px; background:var(--adm-surface-2);"><div style="font-weight:700; margin-bottom:6px; font-size:0.82rem; color:var(--adm-muted);">שייך מתכונים לקבוצה:</div>' + recipeCheckboxes + '</div>' : ''}
        </div>
      \`;
      openModal(existing ? 'עריכת קבוצה' : 'קבוצה חדשה', 'עדכן את פרטי הקבוצה והמתכונים המשויכים', bodyHtml, async () => {
        const recipeIds = Array.from(document.querySelectorAll('.col-assign-rec-cb:checked')).map(el => el.value);
        const payload = {
          name: document.getElementById('edit-col-name')?.value || '',
          subtitle: document.getElementById('edit-col-subtitle')?.value || '',
          icon: document.getElementById('edit-col-icon')?.value || '🍽️',
          colorGradient: document.getElementById('edit-col-gradient')?.value || '',
          coverImage: document.getElementById('edit-col-cover')?.value || null,
          recipeIds
        };
        const url = existing ? ('/api/v1/admin/curated/collections/' + encodeURIComponent(existing.id)) : '/api/v1/admin/curated/collections';
        const method = existing ? 'PUT' : 'POST';
        const res = await adminFetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        if (res.ok) { showToast('הקבוצה נשמרה בהצלחה'); loadCuratedAdminAll(); }
        else showToast('שגיאה בשמירת הקבוצה', true);
      });
    }

    function renderAdminCuratedRecipes() {
      const container = document.getElementById('admin-curated-recipes-list');
      if (!container) return;
      if (adminCuratedRecipes.length === 0) {
        container.innerHTML = '<div style="color:var(--adm-muted);">אין עדיין מתכוני בעלים. ניתן לקדם מתכון מהאפליקציה או לייבא מ-JSON.</div>';
        return;
      }
      const colMap = new Map(adminCuratedCollections.map(c => [c.id, c]));
      container.innerHTML = adminCuratedRecipes.map((r, idx) => {
        const title = r.recipePayload?.title || r.slug;
        const thumbUrl = r.coverImage || r.recipePayload?.imageUrl || '';
        const thumbHtml = renderAdminRecipeThumb(thumbUrl, 'curated-row-thumb', title);
        const colNames = (r.collectionIds || []).map(cid => colMap.get(cid)?.name).filter(Boolean);
        return \`
          <div class="curated-row">
            <div class="curated-row-main">
              \${thumbHtml}
              <div class="curated-row-info">
                <div class="curated-row-title-line">
                  <span class="curated-row-title" title="\${esc(title)}">\${esc(title)}</span>
                  <span class="status-badge \${r.published ? 'active' : 'warning'}">\${r.published ? 'מפורסם' : 'טיוטה'}</span>
                </div>
                <div class="curated-row-sub">
                  קבוצות: \${colNames.length ? esc(colNames.join(', ')) : 'ללא קבוצה'} • <a href="/r/\${esc(r.slug)}" target="_blank" rel="noopener noreferrer" class="ltr-island" style="color:var(--adm-primary);">/r/\${esc(r.slug)}</a>
                </div>
              </div>
            </div>
            <button type="button" class="row-menu-btn" aria-label="פעולות מתכון" aria-expanded="false" onclick="toggleCuratedRowMenu(this)">⋮</button>
            <div class="curated-row-actions">
              <button type="button" class="btn-action btn-secondary btn-icon" title="העלה למעלה" aria-label="העלה למעלה" onclick="moveCuratedRecipe(\${idx}, -1)" \${idx === 0 ? 'disabled' : ''}>⬆️</button>
              <button type="button" class="btn-action btn-secondary btn-icon" title="הורד למטה" aria-label="הורד למטה" onclick="moveCuratedRecipe(\${idx}, 1)" \${idx === adminCuratedRecipes.length - 1 ? 'disabled' : ''}>⬇️</button>
              <button type="button" class="btn-action btn-secondary btn-sm" onclick="toggleCuratedRecipePublish('\${esc(r.id)}', \${!r.published})">\${r.published ? 'הסתר' : 'פרסם'}</button>
              <button type="button" class="btn-action btn-secondary btn-icon" title="ערוך מתכון" aria-label="ערוך מתכון" onclick="openCuratedRecipeEditor('\${esc(r.id)}')">✏️</button>
              <button type="button" class="btn-action btn-secondary btn-icon btn-danger-text" title="מחק מתכון" aria-label="מחק מתכון" onclick="deleteCuratedRecipe('\${esc(r.id)}')">🗑️</button>
            </div>
          </div>
        \`;
      }).join('');
    }

    async function moveCuratedRecipe(idx, delta) {
      const target = idx + delta;
      if (target < 0 || target >= adminCuratedRecipes.length) return;
      const arr = [...adminCuratedRecipes];
      const [moved] = arr.splice(idx, 1);
      arr.splice(target, 0, moved);
      adminCuratedRecipes = arr;
      renderAdminCuratedRecipes();
      await adminFetch('/api/v1/admin/curated/recipes/reorder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderedIds: arr.map(r => r.id) })
      });
    }

    async function toggleCuratedRecipePublish(id, published) {
      const res = await adminFetch('/api/v1/admin/curated/recipes/' + encodeURIComponent(id), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ published })
      });
      if (res.ok) { showToast(published ? 'המתכון פורסם!' : 'המתכון הוסתר'); loadCuratedAdminAll(); }
    }

    async function deleteCuratedRecipe(id) {
      const res = await adminFetch('/api/v1/admin/curated/recipes/' + encodeURIComponent(id), { method: 'DELETE' });
      if (res.ok) { showToast('המתכון נמחק מהמאגר המומלץ'); loadCuratedAdminAll(); }
    }

    function openCuratedRecipeEditor(recId) {
      const rec = adminCuratedRecipes.find(r => r.id === recId);
      if (!rec) return;
      const assigned = new Set(rec.collectionIds || []);
      const colChecks = adminCuratedCollections.map(c => \`
        <label style="display:flex; align-items:center; gap:8px; font-size:0.84rem; margin-bottom:4px; color:var(--adm-text);">
          <input type="checkbox" class="rec-assign-col-cb" value="\${esc(c.id)}" \${assigned.has(c.id) ? 'checked' : ''} />
          <span>\${esc(c.icon)} \${esc(c.name)}</span>
        </label>
      \`).join('');
      const bodyHtml = \`
        <div style="display:flex; flex-direction:column; gap:10px;">
          <div class="form-group">
            <label class="form-label" for="edit-cur-rec-title">שם המתכון</label>
            <input id="edit-cur-rec-title" class="form-input" value="\${esc(rec.recipePayload?.title || '')}" placeholder="שם המתכון" />
          </div>
          <div class="form-group">
            <label class="form-label" for="edit-cur-rec-cover">תמונת שער</label>
            <input id="edit-cur-rec-cover" class="form-input" dir="ltr" value="\${esc(rec.coverImage || '')}" placeholder="https://..." />
          </div>
          <div style="max-height:180px; overflow-y:auto; border:1px solid var(--adm-border); border-radius:10px; padding:8px; background:var(--adm-surface-2);">
            <div style="font-weight:700; margin-bottom:6px; font-size:0.82rem; color:var(--adm-muted);">שייך לקבוצות:</div>
            \${colChecks}
          </div>
        </div>
      \`;
      openModal('עריכת מתכון מומלץ', 'ערוך כותרת, תמונה ושיוך לקבוצות', bodyHtml, async () => {
        const collectionIds = Array.from(document.querySelectorAll('.rec-assign-col-cb:checked')).map(el => el.value);
        const title = document.getElementById('edit-cur-rec-title')?.value || rec.recipePayload?.title;
        const coverImage = document.getElementById('edit-cur-rec-cover')?.value || null;
        const res = await adminFetch('/api/v1/admin/curated/recipes/' + encodeURIComponent(rec.id), {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            recipePayload: { ...rec.recipePayload, title, imageUrl: coverImage },
            coverImage,
            collectionIds
          })
        });
        if (res.ok) { showToast('המתכון עודכן בהצלחה'); loadCuratedAdminAll(); }
        else showToast('שגיאה בעדכון המתכון', true);
      });
    }

    function toggleBulkImportPanel() {
      const p = document.getElementById('admin-bulk-import-panel');
      if (p) p.style.display = p.style.display === 'none' ? 'block' : 'none';
    }

    async function runCuratedBulkImport(dryRun) {
      const raw = document.getElementById('admin-bulk-json-input')?.value || '';
      const reportEl = document.getElementById('admin-bulk-import-report');
      let items;
      try {
        items = JSON.parse(raw);
        if (!Array.isArray(items)) throw new Error('JSON must be an array');
      } catch (e) {
        if (reportEl) reportEl.innerHTML = '<span style="color:var(--adm-danger);">שגיאת JSON: ' + esc(e.message) + '</span>';
        return;
      }
      const res = await adminFetch('/api/v1/admin/curated/recipes/bulk-import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items, dryRun })
      });
      const data = await res.json();
      if (!res.ok) {
        if (reportEl) reportEl.innerHTML = '<span style="color:var(--adm-danger);">' + esc(data.error || 'Import failed') + '</span>';
        return;
      }
      if (reportEl) {
        reportEl.innerHTML = \`<div><strong>\${dryRun ? 'תצוגה מקדימה' : 'יובאו בהצלחה'}:</strong> תקינים: \${data.validCount} | שגיאות: \${data.errorCount}</div>\` +
          (data.preview || []).map(p => \`<div style="color:\${p.valid ? 'var(--adm-success)' : 'var(--adm-danger)'};">#\${p.index} \${esc(p.title)} — \${p.valid ? 'תקין' : esc(p.error)}</div>\`).join('');
      }
      if (!dryRun) {
        showToast('יובאו ' + (data.importedIds?.length || 0) + ' מתכונים מומלצים');
        loadCuratedAdminAll();
      }
    }

    // Auth & API fetch wrapper
    async function adminFetch(url, options = {}) {
      options.headers = options.headers || {};
      if (adminToken) {
        options.headers['Authorization'] = 'Bearer ' + adminToken;
        options.headers['x-admin-token'] = adminToken;
      }
      const res = await fetch(url, options);
      if (res.status === 401 || res.status === 403) {
        adminLogout();
      }
      return res;
    }

    async function handleAdminLogin(e) {
      e.preventDefault();
      const inputEl = document.getElementById('admin-password-input');
      const pass = inputEl ? inputEl.value : '';
      const btn = document.getElementById('login-btn');
      btn.textContent = 'מאמת סיסמה...';
      btn.disabled = true;

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 10000);

      try {
        const res = await fetch('/api/v1/admin/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: pass }),
          signal: controller.signal
        });
        clearTimeout(timeoutId);
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.token) {
          adminToken = data.token;
          localStorage.setItem('myrecipes_admin_token', adminToken);
          document.getElementById('login-overlay').style.display = 'none';
          showToast('ברוך הבא ללוח הניהול! 🍳');
          refreshAll();
        } else {
          const errEl = document.getElementById('login-error');
          if (res.status === 429) {
            errEl.textContent = 'יותר מדי ניסיונות, נסה שוב בעוד דקה';
          } else {
            errEl.textContent = data.error || 'סיסמת ניהול שגויה';
          }
          errEl.style.display = 'block';
        }
      } catch (err) {
        clearTimeout(timeoutId);
        showToast(err && err.name === 'AbortError' ? 'חריגת זמן בחיבור לשרת' : 'שגיאת תקשורת עם השרת', true);
      } finally {
        btn.textContent = 'כניסה למערכת ⚡';
        btn.disabled = false;
      }
    }

    function adminLogout() {
      adminToken = '';
      localStorage.removeItem('myrecipes_admin_token');
      document.getElementById('login-overlay').style.display = 'flex';
    }

    // Data Loaders
    async function refreshAll() {
      await loadStats();
      await loadPromoCodes();
    }

    async function loadStats() {
      try {
        const res = await adminFetch('/api/v1/admin/stats');
        if (res.ok) {
          const s = await res.json();
          const totalUsers = s.totalUsers ?? s.usersCount ?? 0;
          const registeredUsers = s.registeredUsers ?? totalUsers;
          const guestUsers = s.guestUsers ?? 0;
          const proUsers = s.proUsers ?? s.proUsersCount ?? 0;
          const totalRecipes = s.totalRecipes ?? s.recipesCount ?? 0;
          const activePromos = s.activePromoCodes ?? s.activePromoCodesCount ?? 0;
          const vipEmails = s.vipEmailsCount ?? 0;

          const elReg = document.getElementById('kpi-registered');
          const elGuest = document.getElementById('kpi-guests');
          const elPro = document.getElementById('kpi-pro');
          const elRec = document.getElementById('kpi-recipes');
          const elPromos = document.getElementById('kpi-promos');
          const elVips = document.getElementById('kpi-vips');

          if (elReg) elReg.textContent = String(registeredUsers);
          if (elGuest) elGuest.textContent = String(guestUsers);
          if (elPro) elPro.textContent = String(proUsers);
          if (elRec) elRec.textContent = String(totalRecipes);
          if (elPromos) elPromos.textContent = String(activePromos);
          if (elVips) elVips.textContent = String(vipEmails);
        }
      } catch (e) {}
    }

    async function loadPromoCodes() {
      const tbody = document.getElementById('promo-table-body');
      try {
        const res = await adminFetch('/api/v1/admin/promo-codes');
        if (res.ok) {
          const data = await res.json();
          const codes = data.codes || [];
          if (codes.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7" style="text-align: center; color: var(--adm-muted);">אין קודי הטבה פעילים</td></tr>';
            return;
          }
          tbody.innerHTML = codes.map(c => \`
            <tr>
              <td data-label="קוד"><strong>\${renderTechValue(c.code)}</strong></td>
              <td data-label="סוג">\${esc(c.discountType)}</td>
              <td data-label="שימושים">\${c.usedCount} / \${c.maxUses || '∞'}</td>
              <td data-label="סטטוס"><span class="status-badge \${c.isActive ? 'active' : 'inactive'}">\${c.isActive ? 'פעיל' : 'מושהה'}</span></td>
              <td data-label="הערות">\${renderTapText(c.notes || '-')}</td>
              <td data-label="נוצר בתאריך">\${new Date(c.createdAt).toLocaleDateString('he-IL')}</td>
              <td data-label="פעולות" class="actions-cell">
                <div class="actions-row">
                  <button type="button" class="btn-action btn-secondary btn-sm" onclick="togglePromo('\${esc(c.code)}', \${!c.isActive})">\${c.isActive ? 'השהה' : 'הפעל'}</button>
                  <button type="button" class="btn-action btn-secondary btn-icon btn-danger-text" title="מחק קוד הטבה" aria-label="מחק קוד הטבה" onclick="deletePromo('\${esc(c.code)}')">🗑️</button>
                </div>
              </td>
            </tr>\`).join('');
        }
      } catch (e) {}
    }

    async function handleCreatePromo(e) {
      e.preventDefault();
      const code = document.getElementById('promo-code').value.trim();
      const discountType = document.getElementById('promo-type').value;
      const maxUses = parseInt(document.getElementById('promo-max').value) || undefined;
      const notes = document.getElementById('promo-notes').value.trim();

      try {
        const res = await adminFetch('/api/v1/admin/promo-codes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code, discountType, maxUses, notes })
        });
        if (res.ok) {
          showToast('קוד ההטבה נוצר בהצלחה! ✨');
          e.target.reset();
          loadPromoCodes();
          loadStats();
        } else {
          const err = await res.json().catch(() => ({}));
          showToast(err.error || 'שגיאה ביצירת קוד', true);
        }
      } catch (e) {}
    }

    async function togglePromo(code, isActive) {
      try {
        await adminFetch('/api/v1/admin/promo-codes/' + encodeURIComponent(code), {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ isActive })
        });
        showToast('סטטוס הקוד עודכן');
        loadPromoCodes();
        loadStats();
      } catch (e) {}
    }

    async function deletePromo(code) {
      openModal('מחיקת קוד הטבה', 'האם אתה בטוח שברצונך למחוק לצמיתות את הקוד ' + code + '?', '', async () => {
        await adminFetch('/api/v1/admin/promo-codes/' + encodeURIComponent(code), { method: 'DELETE' });
        showToast('קוד ההטבה נמחק');
        loadPromoCodes();
        loadStats();
      });
    }

    async function loadVipEmails() {
      const tbody = document.getElementById('vip-table-body');
      try {
        const res = await adminFetch('/api/v1/admin/vip-emails');
        if (res.ok) {
          const data = await res.json();
          const list = data.emails || [];
          if (list.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5" style="text-align: center; color: var(--adm-muted);">אין מיילים ברשימת VIP</td></tr>';
            return;
          }
          tbody.innerHTML = list.map(v => \`
            <tr>
              <td data-label="אימייל"><strong>\${renderTechValue(v.email)}</strong></td>
              <td data-label="שיוך"><span class="status-badge warning">\${esc(v.tier)}</span></td>
              <td data-label="הערות">\${renderTapText(v.notes || '-')}</td>
              <td data-label="תאריך">\${new Date(v.createdAt).toLocaleDateString('he-IL')}</td>
              <td data-label="פעולות" class="actions-cell">
                <button type="button" class="btn-action btn-secondary btn-icon btn-danger-text" title="הסר מרשימת VIP" aria-label="הסר מרשימת VIP" onclick="deleteVipEmail('\${esc(v.email)}')">🗑️</button>
              </td>
            </tr>\`).join('');
        }
      } catch (e) {}
    }

    async function handleAddVipEmail(e) {
      e.preventDefault();
      const email = document.getElementById('vip-email').value.trim();
      const notes = document.getElementById('vip-notes').value.trim();
      try {
        const res = await adminFetch('/api/v1/admin/vip-emails', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, tier: 'family_vip', notes })
        });
        if (res.ok) {
          showToast('המייל נוסף בהצלחה לרשימת ה-VIP! 👑');
          e.target.reset();
          loadVipEmails();
          loadStats();
        } else {
          const err = await res.json().catch(() => ({}));
          showToast(err.error || 'שגיאה בהוספת מייל', true);
        }
      } catch (e) {}
    }

    async function deleteVipEmail(email) {
      openModal('הסרת VIP', 'להסיר את כתובת המייל ' + email + ' מרשימת ה-VIP?', '', async () => {
        await adminFetch('/api/v1/admin/vip-emails/' + encodeURIComponent(email), { method: 'DELETE' });
        showToast('המייל הוסר מרשימת ה-VIP');
        loadVipEmails();
        loadStats();
      });
    }

    // Users Tab: Debounced Search, Filter Pills & Server/Fallback Pagination
    function isGuestUserRecord(u) {
      if (!u) return false;
      if (typeof u.isGuest === 'boolean') return u.isGuest;
      const email = String(u.email || '').toLowerCase();
      const id = String(u.id || '').toLowerCase();
      return !email || email.endsWith('@guest.local') || email.endsWith('@anon.local') || email.startsWith('guest_') || id.startsWith('guest_');
    }

    function handleUsersSearchInput(val) {
      usersSearch = String(val || '').trim();
      if (usersSearchTimer) clearTimeout(usersSearchTimer);
      usersSearchTimer = setTimeout(() => {
        usersPage = 1;
        loadUsers();
      }, 300);
    }

    function setUsersFilter(filterKey) {
      usersFilter = filterKey || 'all';
      usersPage = 1;
      document.querySelectorAll('.filter-pill[data-user-filter]').forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-user-filter') === usersFilter);
      });
      loadUsers();
    }

    function changeUsersPage(delta) {
      const next = usersPage + delta;
      if (next < 1 || next > usersTotalPages) return;
      usersPage = next;
      loadUsers();
    }

    function toggleUserMobileCard(btn) {
      const card = btn && btn.closest('.user-mobile-card');
      if (!card) return;
      const expanded = card.classList.toggle('expanded');
      btn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    }

    async function loadUsers() {
      const tbody = document.getElementById('users-table-body');
      const mobileList = document.getElementById('users-mobile-cards');
      const badge = document.getElementById('users-total-badge');
      const pageInfo = document.getElementById('users-page-info');
      const prevBtn = document.getElementById('users-prev-btn');
      const nextBtn = document.getElementById('users-next-btn');

      try {
        const params = new URLSearchParams();
        params.set('page', String(usersPage));
        params.set('pageSize', String(usersPageSize));
        if (usersSearch) params.set('search', usersSearch);
        if (usersFilter && usersFilter !== 'all') params.set('filter', usersFilter);

        const res = await adminFetch('/api/v1/admin/users?' + params.toString());
        if (!res.ok) return;
        const data = await res.json();
        const rawUsers = Array.isArray(data.users) ? data.users : [];
        const hasServerPaging = typeof data.total === 'number' || typeof data.totalPages === 'number' || (data.pagination && typeof data.pagination.total === 'number');

        let users = rawUsers;
        let totalCount = rawUsers.length;
        let page = usersPage;
        let totalPages = 1;

        if (hasServerPaging) {
          totalCount = data.total ?? data.pagination?.total ?? rawUsers.length;
          page = data.page ?? data.pagination?.page ?? usersPage;
          const srvSize = data.pageSize ?? data.pagination?.pageSize ?? usersPageSize;
          totalPages = data.totalPages ?? data.pagination?.totalPages ?? Math.max(1, Math.ceil(totalCount / srvSize));
        } else {
          // Graceful client-side fallback when older unpaginated payload arrives
          let filtered = rawUsers.filter(u => {
            const guest = isGuestUserRecord(u);
            if (usersFilter === 'registered' && guest) return false;
            if (usersFilter === 'guest' && !guest) return false;
            if (usersFilter === 'pro' && !u.isPro) return false;
            if (usersSearch) {
              const q = usersSearch.toLowerCase();
              const hay = [u.name, u.email, u.id].map(x => String(x || '').toLowerCase()).join(' ');
              if (!hay.includes(q)) return false;
            }
            return true;
          });
          totalCount = filtered.length;
          totalPages = Math.max(1, Math.ceil(totalCount / usersPageSize));
          page = Math.min(Math.max(1, usersPage), totalPages);
          const start = (page - 1) * usersPageSize;
          users = filtered.slice(start, start + usersPageSize);
        }

        usersPage = page;
        usersTotalPages = totalPages;

        if (badge) badge.textContent = totalCount.toLocaleString('he-IL') + ' משתמשים';
        if (pageInfo) pageInfo.textContent = 'עמוד ' + page + ' מתוך ' + totalPages;
        if (prevBtn) prevBtn.disabled = page <= 1;
        if (nextBtn) nextBtn.disabled = page >= totalPages;

        if (users.length === 0) {
          tbody.innerHTML = '<tr><td colspan="7" style="text-align: center; color: var(--adm-muted);">לא נמצאו משתמשים תואמים</td></tr>';
          if (mobileList) mobileList.innerHTML = '<div style="text-align: center; color: var(--adm-muted); padding: 16px;">לא נמצאו משתמשים תואמים</div>';
          return;
        }

        tbody.innerHTML = users.map(u => {
          const guest = isGuestUserRecord(u);
          const displayName = u.name || u.id;
          const dateStr = u.createdAt ? new Date(u.createdAt).toLocaleDateString('he-IL') : '-';
          return \`
            <tr>
              <td data-label="שם / מזהה"><strong>\${renderTapText(displayName)}</strong></td>
              <td data-label="אימייל">\${renderTechValue(u.email || '-')}</td>
              <td data-label="סוג"><span class="status-badge \${guest ? 'neutral' : 'info'}">\${guest ? 'אורח' : 'Google'}</span></td>
              <td data-label="סטטוס Pro"><span class="status-badge \${u.isPro ? 'active' : 'neutral'}">\${u.isPro ? 'Pro פעיל 👑' : 'חינם'}</span></td>
              <td data-label="סוג מנוי">\${esc(u.proTier || 'free')}</td>
              <td data-label="הצטרפות">\${esc(dateStr)}</td>
              <td data-label="פעולות" class="actions-cell">
                <button type="button" class="btn-action btn-secondary btn-sm" onclick="toggleUserPro('\${esc(u.id)}', \${!u.isPro})">\${u.isPro ? 'שנמך לחינם' : 'שדרג ל-Pro 🌟'}</button>
              </td>
            </tr>\`;
        }).join('');

        if (mobileList) {
          mobileList.innerHTML = users.map(u => {
            const guest = isGuestUserRecord(u);
            const displayName = u.name || (guest ? 'אורח' : u.id);
            const dateStr = u.createdAt ? new Date(u.createdAt).toLocaleDateString('he-IL') : '-';
            return \`
              <div class="user-mobile-card">
                <div class="user-mobile-top">
                  <div class="user-mobile-identity">
                    <div class="user-mobile-name" title="\${esc(displayName)}">\${esc(displayName)}</div>
                    <div class="user-mobile-email">\${renderTechValue(u.email || u.id)}</div>
                  </div>
                  <button type="button" class="user-mobile-chevron" aria-label="פרטי משתמש" aria-expanded="false" onclick="toggleUserMobileCard(this)">▾</button>
                </div>
                <div class="user-mobile-meta">
                  <div class="user-mobile-badges">
                    <span class="status-badge \${guest ? 'neutral' : 'info'}">\${guest ? 'אורח' : 'Google'}</span>
                    <span class="status-badge \${u.isPro ? 'active' : 'neutral'}">\${u.isPro ? 'Pro 👑' : 'חינם'}</span>
                  </div>
                  <button type="button" class="btn-action btn-secondary btn-sm" onclick="toggleUserPro('\${esc(u.id)}', \${!u.isPro})">\${u.isPro ? 'שנמך לחינם' : 'שדרג ל-Pro 🌟'}</button>
                </div>
                <div class="user-mobile-details">
                  <div><strong>מזהה:</strong> \${renderTechValue(u.id)}</div>
                  <div><strong>אימייל מלא:</strong> \${renderTechValue(u.email || '-')}</div>
                  <div><strong>סוג מנוי:</strong> \${esc(u.proTier || 'free')} • <strong>הצטרפות:</strong> \${esc(dateStr)}</div>
                </div>
              </div>\`;
          }).join('');
        }
      } catch (e) {}
    }

    async function toggleUserPro(userId, isPro) {
      try {
        await adminFetch('/api/v1/admin/users/' + encodeURIComponent(userId) + '/pro', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ isPro, proTier: 'lifetime_pro' })
        });
        showToast('סטטוס המשתמש עודכן');
        loadUsers();
        loadStats();
      } catch (e) {}
    }

    // Discovery Tab: Publish & Read-Only Published List
    async function loadPublishedTrends() {
      const container = document.getElementById('published-trends-list');
      const countBadge = document.getElementById('trends-count-badge');
      if (!container) return;

      try {
        const res = await fetch('/api/v1/recipes/trends');
        if (!res.ok) {
          container.innerHTML = '<div style="color: var(--adm-muted);">לא ניתן לטעון את רשימת הגילוי כרגע.</div>';
          return;
        }
        const data = await res.json();
        const trends = Array.isArray(data.trends) ? data.trends : (Array.isArray(data) ? data : []);
        if (countBadge) countBadge.textContent = trends.length + ' מתכונים';

        if (trends.length === 0) {
          container.innerHTML = '<div style="color: var(--adm-muted);">אין עדיין מתכונים שפורסמו לטאב הגילוי.</div>';
          return;
        }

        container.innerHTML = trends.map(t => {
          const thumbHtml = renderAdminRecipeThumb(t.imageUrl, 'discover-thumb', t.title || '');
          return \`
            <div class="discover-item">
              \${thumbHtml}
              <div class="discover-meta">
                <div class="discover-title" title="\${esc(t.title)}">\${esc(t.title)}</div>
                <div class="discover-sub">
                  \${t.category ? '<span class="status-badge info">' + esc(t.category) + '</span>' : ''}
                  \${t.platform ? '<span class="status-badge neutral">' + esc(t.platform) + '</span>' : ''}
                  \${t.creator ? renderTechValue(t.creator) : ''}
                </div>
                \${t.sourceUrl ? '<div style="font-size:0.74rem; color:var(--adm-muted);"><a href="' + esc(t.sourceUrl) + '" target="_blank" rel="noopener noreferrer" class="tech-truncate" dir="ltr" style="color:var(--adm-primary);" title="' + esc(t.sourceUrl) + '">' + esc(t.sourceUrl) + '</a></div>' : ''}
              </div>
            </div>\`;
        }).join('');
      } catch (_e) {
        container.innerHTML = '<div style="color: var(--adm-muted);">שגיאה בטעינת מתכונים מפורסמים.</div>';
      }
    }

    async function handlePublishTrend(e) {
      e.preventDefault();
      const url = document.getElementById('trend-url').value.trim();
      const btn = document.getElementById('btn-publish-trend');
      btn.textContent = 'מחלץ ומפרסם מתכון... ⏳';
      btn.disabled = true;

      try {
        const res = await adminFetch('/api/v1/admin/trends', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url }),
        });
        if (res.ok) {
          const data = await res.json();
          showToast('המתכון "' + (data.recipe?.title || 'החדש') + '" פורסם בהצלחה לטאב הגילוי! 🎉');
          e.target.reset();
          loadPublishedTrends();
        } else {
          const err = await res.json().catch(() => ({}));
          showToast(err.error || 'שגיאה בחילוץ ופרסום', true);
        }
      } catch (err) {
        showToast('שגיאת תקשורת עם השרת', true);
      } finally {
        btn.textContent = 'חלץ ופרסם לגילוי ✨';
        btn.disabled = false;
      }
    }

    // Growth & Supermarkets
    async function loadGrowthOverview() {
      try {
        const res = await adminFetch('/api/v1/admin/growth-overview');
        if (!res.ok) return;
        const data = await res.json();
        const f = data.funnel || {};
        document.getElementById('g-shares').textContent = String(f.shareCreated || 0);
        document.getElementById('g-views').textContent = String(f.shareViews || 0);
        document.getElementById('g-saves').textContent = (f.sharedRecipeSaved || 0) + ' (' + ((f.savesPerViewRatio || 0) * 100).toFixed(1) + '%)';
        document.getElementById('g-signups').textContent = (f.signupStarted || 0) + '/' + (f.signupCompleted || 0);
        document.getElementById('g-redirects').textContent = String(f.affiliateRedirects || 0);

        currentGlobalKillSwitch = Boolean(data.globalKillSwitch);
        const gkBtn = document.getElementById('btn-global-kill');
        if (gkBtn) {
          gkBtn.textContent = currentGlobalKillSwitch ? '▶️ הפעל הפניות (מושבת)' : '⏸️ השבתה גלובלית (פעיל)';
        }

        const checks = data.sampleChecks || [];
        const merchBody = document.getElementById('merchants-table-body');
        merchBody.innerHTML = (data.merchants || []).map(m => {
          const mChecks = checks.filter(c => c.merchantId === m.id && c.passed);
          const hasPassedChecks = mChecks.length > 0;
          return \`
            <tr>
              <td data-label="רשת">
                <div><strong>\${esc(m.displayName)}</strong></div>
                <div>\${renderTechValue(m.id)}</div>
              </td>
              <td data-label="סטטוס"><span class="status-badge \${m.status === 'referral_only' ? 'referral_only' : 'disabled'}">\${m.status === 'referral_only' ? 'הפניות פעילות' : 'מושבת'}</span></td>
              <td data-label="מתג השבתה"><button type="button" class="btn-action btn-secondary btn-sm" onclick="toggleMerchantKill('\${esc(m.id)}', \${!m.killSwitch})">\${m.killSwitch ? 'הפעל חנות' : 'השבת'}</button></td>
              <td data-label="בדיקות קישור"><span class="status-badge \${hasPassedChecks ? 'success' : 'warning'}">\${mChecks.length} תקינות</span></td>
              <td data-label="פעולות" class="actions-cell">
                <div class="actions-row">
                  <button type="button" class="btn-action btn-secondary btn-sm" onclick="promptSampleCheckModal('\${esc(m.id)}')">🧪 בדיקה</button>
                  <button type="button" class="btn-action btn-sm" \${!hasPassedChecks && m.status !== 'referral_only' ? 'disabled title="יש להריץ בדיקת קישורים תחילה"' : ''} onclick="updateMerchantStatus('\${esc(m.id)}', '\${m.status === 'referral_only' ? 'disabled' : 'referral_only'}')">\${m.status === 'referral_only' ? 'השבת' : 'הפעל הפניות'}</button>
                </div>
              </td>
            </tr>\`;
        }).join('');

        const skuBody = document.getElementById('sku-table-body');
        skuBody.innerHTML = (data.mappings || []).length === 0
          ? '<tr><td colspan="6" style="text-align:center;color:var(--adm-muted);">אין מיפויים ידניים</td></tr>'
          : data.mappings.map(mp => \`
              <tr>
                <td data-label="מצרך"><strong>\${esc(mp.normalizedName)}</strong></td>
                <td data-label="חנות">\${esc(mp.merchantId)}</td>
                <td data-label="מוצר ומק״ט">\${renderTapText(mp.productName)} \${renderTechValue(mp.sku)}</td>
                <td data-label="מקור"><span class="status-badge \${mp.source === 'auto' ? 'info' : 'active'}">\${mp.source === 'auto' ? 'אוטומטי' : 'ידני נעול'}</span></td>
                <td data-label="עדכון">\${esc((mp.verifiedAt || '').slice(0,10))}</td>
                <td data-label="פעולות" class="actions-cell"><button type="button" class="btn-action btn-secondary btn-icon btn-danger-text" title="מחק מיפוי" aria-label="מחק מיפוי" onclick="deleteSkuMapping('\${esc(mp.id)}')">🗑️</button></td>
              </tr>\`).join('');

        const repBody = document.getElementById('reports-table-body');
        repBody.innerHTML = (data.reports || []).length === 0
          ? '<tr><td colspan="5" style="text-align:center;color:var(--adm-muted);">אין דיווחים פתוחים 🎉</td></tr>'
          : data.reports.map(r => \`
              <tr>
                <td data-label="שיתוף">\${renderTechValue(r.shareId)}</td>
                <td data-label="סיבה">\${esc(r.reason)}</td>
                <td data-label="פרטים">\${renderTapText(r.details || '-')}</td>
                <td data-label="סטטוס"><span class="status-badge \${r.status === 'open' ? 'disabled' : 'active'}">\${esc(r.status)}</span></td>
                <td data-label="פעולות" class="actions-cell">
                  \${r.status === 'open'
                    ? \`<div class="actions-row"><button type="button" class="btn-action btn-secondary btn-sm btn-danger-text" onclick="resolveReport('\${esc(r.id)}', 'revoke')">🚫 בטל והסר</button><button type="button" class="btn-action btn-secondary btn-sm" onclick="resolveReport('\${esc(r.id)}', 'dismiss')">דחה</button></div>\`
                    : 'טופל'}
                </td>
              </tr>\`).join('');

        const auditHtml = (data.auditLogs || []).slice(0, 10).map(a =>
          '<div style="padding:5px 0;border-bottom:1px solid var(--adm-border-subtle);">[' + esc(a.createdAt.slice(0,19)) + '] <strong>' + esc(a.merchantId) + '</strong>: ' + esc(a.action) + '</div>'
        ).join('');
        document.getElementById('growth-audit-list').innerHTML = auditHtml || '<div>אין שינויים מתועדים עדיין</div>';
      } catch (e) {}
    }

    // Supermarket Catalogs & Price List Status
    async function loadCatalogStatus() {
      const tbody = document.getElementById('catalogs-table-body');
      try {
        const res = await adminFetch('/api/v1/admin/catalog/status');
        if (!res.ok) return;
        const data = await res.json();
        const chains = data.chains || [];
        tbody.innerHTML = chains.map(c => {
          const isDefunct = !c.enabled;
          const statusBadge = isDefunct
            ? '<span class="status-badge disabled">⚪ מושבת</span>'
            : (c.lastRun?.status === 'success'
                ? '<span class="status-badge active">🟢 נקלט בהצלחה</span>'
                : (c.lastRun?.status === 'failed'
                    ? '<span class="status-badge disabled">🔴 נכשל</span>'
                    : '<span class="status-badge pending">🟡 ממתין לקליטה</span>'));

          const notesHtml = c.notes
            ? \`<div style="font-size: 0.74rem; color: var(--adm-muted); margin-top: 2px;">\${renderTapText(c.notes)}</div>\`
            : '';

          const fileInfo = c.lastFile
            ? \`<div style="font-size: 0.74rem; color: var(--adm-muted); margin-top: 4px; max-width: 220px;">\${renderTechValue(c.lastFile)}</div>\`
            : '';

          return \`
          <tr style="\${isDefunct ? 'opacity: 0.78;' : ''}">
            <td data-label="רשת מזון">
              <div><strong>\${esc(c.chainName)}</strong>\${notesHtml}</div>
            </td>
            <td data-label="מזהה רשת">\${renderTechValue(c.chainId)}</td>
            <td data-label="סניף מועדף">
              <div style="display: inline-flex; align-items: center; gap: 4px;">
                <input type="text" id="store-\${esc(c.chainKey)}" value="\${esc(c.preferredStoreId || '')}" class="store-inline-input" placeholder="סניף" \${isDefunct ? 'disabled' : ''} />
                <button type="button" class="btn-action btn-secondary btn-icon" style="min-height: 28px; min-width: 28px; padding: 2px 6px;" onclick="saveChainStore('\${esc(c.chainKey)}')" \${isDefunct ? 'disabled' : ''} title="שמור סניף" aria-label="שמור סניף">💾</button>
              </div>
            </td>
            <td data-label="סטטוס">
              <div>\${statusBadge}\${fileInfo}</div>
            </td>
            <td data-label="מוצרים שנקלטו"><strong>\${Number(c.totalProducts || c.lastRun?.rowsImported || 0).toLocaleString()}</strong></td>
            <td data-label="פעולות" class="actions-cell">
              <div class="actions-row">
                <button type="button" class="btn-action btn-sm" onclick="syncChainCatalog('\${esc(c.chainKey)}')" \${isDefunct ? 'disabled' : ''}>סנכרן 🔄</button>
                <button type="button" class="btn-action btn-secondary btn-sm" onclick="importFromUrlPrompt('\${esc(c.chainKey)}')" \${isDefunct ? 'disabled' : ''}>🌐 מקישור</button>
                <label class="btn-action btn-secondary btn-sm" style="cursor: pointer; \${isDefunct ? 'opacity: 0.48; pointer-events: none;' : ''}">
                  📁 קובץ
                  <input type="file" accept=".gz,.xml" style="display: none;" onchange="handleSmartPriceFileUpload(event, '\${esc(c.chainKey)}')" />
                </label>
              </div>
            </td>
          </tr>\`;
        }).join('');
      } catch (e) {}
    }

    async function saveChainStore(chainKey) {
      const input = document.getElementById('store-' + chainKey);
      const storeId = input ? input.value.trim() : '';
      if (!storeId) return showToast('נא להזין מספר סניף', true);

      try {
        const res = await adminFetch('/api/v1/admin/catalog/config/' + encodeURIComponent(chainKey), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ preferredStoreId: storeId })
        });
        if (res.ok) {
          showToast('סניף מועדף נשמר בהצלחה (' + storeId + ') 💾');
        } else {
          showToast('שגיאה בשמירת סניף מועדף', true);
        }
      } catch {
        showToast('שגיאה בתקשורת', true);
      }
    }

    async function syncChainCatalog(chainKey) {
      const storeInput = document.getElementById('store-' + chainKey);
      const storeId = storeInput ? storeInput.value.trim() : undefined;

      showToast('מתחיל סנכרון מחירון ישירות מפורטל הרשת... ⏳');
      try {
        const res = await adminFetch('/api/v1/admin/catalog/import/' + encodeURIComponent(chainKey), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ storeId: storeId })
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          if (data.result?.skipped) {
            showToast('הרשת סומנה כמושבתת: ' + data.result.reason, false);
          } else {
            showToast('המחירון סונכרן ונקלט בהצלחה! (' + (data.result?.rowsImported || 0) + ' מוצרים) 🎉');
          }
          loadCatalogStatus();
          loadMappingSuggestions();
        } else {
          showToast(data.error || 'שגיאה בסנכרון מחירון', true);
        }
      } catch (e) {
        showToast('שגיאה בסנכרון', true);
      }
    }

    // Alias for backward compatibility
    const refreshChainCatalog = syncChainCatalog;

    function importFromUrlPrompt(chainKey) {
      const bodyHtml = \`
        <div class="form-group" style="text-align: right;">
          <label class="form-label" for="modal-import-url">כתובת מלאה לקובץ המחירון (.gz / .xml)</label>
          <input type="url" id="modal-import-url" class="form-input" dir="ltr" placeholder="https://..." />
        </div>\`;
      openModal('ייבוא מחירון מקישור', 'הזן כתובת מלאה לקובץ המחירון (לדוגמה קובץ Azure Blob של חצי חינם או שופרסל).', bodyHtml, async () => {
        const urlInput = document.getElementById('modal-import-url');
        const url = urlInput ? urlInput.value.trim() : '';
        if (!url) return;

        const storeInput = document.getElementById('store-' + chainKey);
        const storeId = storeInput ? storeInput.value.trim() : undefined;

        showToast('מוריד ומייבא מחירון ישירות מהכתובת... ⏳');
        try {
          const res = await adminFetch('/api/v1/admin/catalog/import/' + encodeURIComponent(chainKey), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: url, storeId: storeId })
          });
          const data = await res.json().catch(() => ({}));
          if (res.ok) {
            showToast('המחירון נסרק ונקלט בהצלחה מכתובת ה-URL! (' + (data.result?.rowsImported || 0) + ' מוצרים) 🎉');
            loadCatalogStatus();
            loadMappingSuggestions();
          } else {
            showToast(data.error || 'שגיאה בייבוא המחירון מהכתובת', true);
          }
        } catch (e) {
          showToast('שגיאה בייבוא מהכתובת', true);
        }
      });
    }

    async function handleSmartPriceFileUpload(event, chainKey) {
      const file = event.target.files && event.target.files[0];
      if (!file) return;

      const isGzip = file.name.endsWith('.gz');
      const storeInput = document.getElementById('store-' + chainKey);
      const storeId = storeInput ? storeInput.value.trim() : undefined;
      const CHUNK_SIZE = 2.5 * 1024 * 1024; // 2.5MB per chunk (safely under Vercel 4.5MB limit)

      if (file.size <= CHUNK_SIZE) {
        showToast('מעלה ומפענח קובץ מחירון עבור הרשת... ⏳');
        const reader = new FileReader();
        reader.onload = async () => {
          try {
            const base64Content = (reader.result || '').split(',')[1] || '';
            const res = await adminFetch('/api/v1/admin/catalog/upload/' + encodeURIComponent(chainKey), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                content: base64Content,
                isGzip: isGzip,
                fileName: file.name,
                storeId: storeId
              })
            });

            const data = await res.json().catch(() => ({}));
            if (res.ok) {
              showToast('קובץ המחירון נקלט בהצלחה! (' + (data.result?.rowsImported || 0) + ' מוצרים) 🎉');
              loadCatalogStatus();
              loadMappingSuggestions();
            } else {
              showToast(data.error || 'שגיאה בפענוח קובץ המחירון', true);
            }
          } catch (err) {
            showToast('שגיאה בהעלאת הקובץ לשרת', true);
          }
        };
        reader.readAsDataURL(file);
        return;
      }

      // Multi-chunk upload for large files
      const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
      const uploadId = 'up_' + Date.now() + '_' + Math.random().toString(36).substring(2, 8);
      showToast('קובץ גדול (' + (file.size / (1024 * 1024)).toFixed(1) + 'MB). מעלה ב-' + totalChunks + ' מקטעים... ⏳');

      try {
        for (let index = 0; index < totalChunks; index++) {
          const start = index * CHUNK_SIZE;
          const end = Math.min(start + CHUNK_SIZE, file.size);
          const chunkBlob = file.slice(start, end);

          const chunkBase64 = await new Promise((resolve, reject) => {
            const r = new FileReader();
            r.onload = () => resolve((r.result || '').split(',')[1] || '');
            r.onerror = reject;
            r.readAsDataURL(chunkBlob);
          });

          showToast('מעלה מקטע ' + (index + 1) + ' מתוך ' + totalChunks + '... ⏳');

          const res = await adminFetch('/api/v1/admin/catalog/upload/' + encodeURIComponent(chainKey) + '/chunk', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              uploadId: uploadId,
              index: index,
              totalChunks: totalChunks,
              data: chunkBase64,
              isGzip: isGzip,
              fileName: file.name,
              storeId: storeId
            })
          });

          if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            throw new Error(errData.error || ('שגיאה בהעלאת מקטע ' + (index + 1)));
          }

          if (index === totalChunks - 1) {
            const data = await res.json();
            showToast('כל המקטעים נקלטו ועובדו בהצלחה! (' + (data.result?.rowsImported || 0) + ' מוצרים) 🎉');
            loadCatalogStatus();
            loadMappingSuggestions();
          }
        }
      } catch (err) {
        showToast(err.message || 'שגיאה בהעלאת מקטעי הקובץ', true);
      }
    }

    // Mapping Suggestions Queue
    async function loadMappingSuggestions() {
      const tbody = document.getElementById('suggestions-table-body');
      try {
        const res = await adminFetch('/api/v1/admin/catalog/suggestions');
        if (!res.ok) return;
        const data = await res.json();
        const suggestions = data.suggestions || [];
        if (suggestions.length === 0) {
          tbody.innerHTML = '<tr><td colspan="6" style="text-align: center; color: var(--adm-muted);">אין הצעות ממתינות כרגע 🎉</td></tr>';
          return;
        }
        tbody.innerHTML = suggestions.map(s => \`
          <tr>
            <td data-label="מצרך במתכון"><strong>\${esc(s.ingredientName)}</strong></td>
            <td data-label="רשת">\${esc(s.chain)}</td>
            <td data-label="מוצר בקטלוג">\${renderTapText(s.productName)}</td>
            <td data-label="מחיר">\${esc(s.price || '-')} ₪</td>
            <td data-label="רמת ביטחון"><span class="status-badge \${s.confidence >= 90 ? 'active' : 'warning'}">\${s.confidence}% (\${esc(s.method)})</span></td>
            <td data-label="פעולות" class="actions-cell">
              <div class="actions-row">
                <button type="button" class="btn-action btn-sm" onclick="approveSuggestion('\${esc(s.id)}')">אשר ✓</button>
                <button type="button" class="btn-action btn-secondary btn-sm btn-danger-text" onclick="rejectSuggestion('\${esc(s.id)}')">דחה ✗</button>
              </div>
            </td>
          </tr>\`).join('');
      } catch (e) {}
    }

    async function approveSuggestion(id) {
      const res = await adminFetch('/api/v1/admin/catalog/suggestions/approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ suggestionIds: [id] })
      });
      if (res.ok) {
        showToast('המיפוי אושר ונשמר בהצלחה! ✨');
        loadMappingSuggestions();
        loadGrowthOverview();
      }
    }

    async function approveAllSuggestions() {
      openModal('אישור גורף', 'האם אתה בטוח שברצונך לאשר את כל המיפויים הממתינים בתור?', '', async () => {
        const rows = document.querySelectorAll('#suggestions-table-body button[onclick^="approveSuggestion"]');
        const ids = Array.from(rows).map(b => b.getAttribute('onclick').match(/'([^']+)'/)?.[1]).filter(Boolean);
        if (ids.length === 0) return;
        const res = await adminFetch('/api/v1/admin/catalog/suggestions/approve', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ suggestionIds: ids })
        });
        if (res.ok) {
          showToast('כל המיפויים אושרו בהצלחה! ⚡');
          loadMappingSuggestions();
          loadGrowthOverview();
        }
      });
    }

    async function rejectSuggestion(id) {
      const res = await adminFetch('/api/v1/admin/catalog/suggestions/reject', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ suggestionId: id })
      });
      if (res.ok) {
        showToast('ההצעה נדחתה');
        loadMappingSuggestions();
      }
    }

    // Modal-based Sample Check
    function promptSampleCheckModal(merchantId) {
      const bodyHtml = \`
        <div class="form-group" style="text-align: right;">
          <label class="form-label" for="modal-sample-input">הזן לפחות 3 מצרכים בעברית (מופרדים בפסיקים):</label>
          <input type="text" id="modal-sample-input" class="form-input" value="שמן זית, חלב 3%, עגבניות שרי" />
        </div>\`;
      openModal('בדיקת קישורים לדוגמה (Sample Check)', 'המערכת תבצע בדיקת תקינות לקישורי הרשת כדי לוודא שאין חסימות.', bodyHtml, async () => {
        const raw = document.getElementById('modal-sample-input').value;
        const testedQueries = raw.split(',').map(s => s.trim()).filter(Boolean);
        const res = await adminFetch('/api/v1/admin/merchants/' + encodeURIComponent(merchantId) + '/sample-check', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ testedQueries })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) { showToast(data.error || 'הבדיקה נכשלה', true); return; }
        showToast('בדיקת הקישורים עברה בהצלחה! ניתן להפעיל הפניות לרשת 🎉');
        loadGrowthOverview();
      });
    }

    async function updateMerchantStatus(merchantId, status) {
      const res = await adminFetch('/api/v1/admin/merchants/' + encodeURIComponent(merchantId), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status })
      });
      if (res.ok) {
        showToast('סטטוס החנות עודכן בהצלחה');
        loadGrowthOverview();
      } else {
        const err = await res.json().catch(() => ({}));
        showToast(err.error || 'לא ניתן לעדכן סטטוס', true);
      }
    }

    async function toggleMerchantKill(merchantId, killSwitch) {
      const res = await adminFetch('/api/v1/admin/merchants/' + encodeURIComponent(merchantId), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ killSwitch })
      });
      if (res.ok) {
        showToast('מתג ההשבתה עודכן');
        loadGrowthOverview();
      }
    }

    async function toggleGlobalKillSwitch() {
      const res = await adminFetch('/api/v1/admin/referrals/kill-switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ disabled: !currentGlobalKillSwitch })
      });
      if (res.ok) {
        showToast('מתג השבתה גלובלי עודכן');
        loadGrowthOverview();
      }
    }

    async function handleAddSkuMapping(e) {
      e.preventDefault();
      const body = {
        normalizedName: document.getElementById('sku-ingredient').value.trim(),
        merchantId: document.getElementById('sku-merchant').value,
        sku: document.getElementById('sku-code').value.trim(),
        productName: document.getElementById('sku-product-name').value.trim(),
        productUrl: document.getElementById('sku-url').value.trim(),
      };
      const res = await adminFetch('/api/v1/admin/ingredient-mappings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      if (res.ok) {
        showToast('מיפוי ידני נעול נשמר בהצלחה! 🔒');
        e.target.reset();
        loadGrowthOverview();
      } else {
        const err = await res.json().catch(() => ({}));
        showToast(err.error || 'שגיאה בשמירת מיפוי', true);
      }
    }

    async function deleteSkuMapping(id) {
      openModal('מחיקת מיפוי ידני', 'האם אתה בטוח שברצונך למחוק מיפוי זה?', '', async () => {
        await adminFetch('/api/v1/admin/ingredient-mappings/' + encodeURIComponent(id), { method: 'DELETE' });
        showToast('המיפוי נמחק');
        loadGrowthOverview();
      });
    }

    async function resolveReport(reportId, action) {
      const res = await adminFetch('/api/v1/admin/share-reports/' + encodeURIComponent(reportId) + '/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action })
      });
      if (res.ok) {
        showToast(action === 'revoke' ? 'הקישור בוטל והוסר' : 'הדיווח טופל');
        loadGrowthOverview();
      }
    }

    function escapeRepairHtml(val) {
      return String(val == null ? '' : val)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    async function runRecipeImageRepairAction(dryRun) {
      if (!dryRun) {
        const confirmed = confirm('האם אתה בטוח שברצונך לבצע תיקון אמיתי והעלאת תמונות ל-Cloudinary עבור מתכונים פגועים?');
        if (!confirmed) return;
      }

      const dryBtn = document.getElementById('btn-repair-dry-run');
      const applyBtn = document.getElementById('btn-repair-apply');
      const statusEl = document.getElementById('repair-images-status');
      const reportEl = document.getElementById('repair-images-report');

      if (dryBtn) dryBtn.disabled = true;
      if (applyBtn) applyBtn.disabled = true;
      if (statusEl) {
        statusEl.style.display = 'block';
        statusEl.textContent = dryRun ? 'מריץ בדיקת Dry-Run...' : 'מתקן ומעלה תמונות ל-Cloudinary...';
      }

      try {
        const res = await adminFetch('/api/v1/admin/repair-recipe-images', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ dryRun: Boolean(dryRun), limit: 200 })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          const errMsg = data.error || 'שגיאה בהרצת תיקון התמונות';
          if (statusEl) statusEl.textContent = 'שגיאה: ' + errMsg;
          showToast(errMsg, true);
          return;
        }

        if (statusEl) {
          statusEl.textContent = data.dryRun
            ? 'בדיקת Dry-Run הושלמה.'
            : 'התיקון הושלם: תוקנו ' + (data.repaired || 0) + ' מתכונים.';
        }

        const b = data.breakdown || {};
        let html = '<div style="display:flex; gap:10px; flex-wrap:wrap; margin-bottom:10px; font-size:0.84rem;">' +
          '<span><strong>נסרקו:</strong> ' + (data.totalScanned || 0) + '</span>' +
          '<span><strong>קבועות תקינות:</strong> ' + (data.alreadyPermanent || 0) + '</span>' +
          '<span><strong>ניתנות לתיקון:</strong> ' + (data.fixable || 0) + '</span>' +
          '<span><strong>לא ניתנות לשחזור:</strong> ' + (data.notFixable || 0) + '</span>' +
          '<span><strong>CDN חי:</strong> ' + (b.aliveSocialCdn || 0) + '</span>' +
          '<span><strong>CDN מת:</strong> ' + (b.deadSocialCdn || 0) + '</span>' +
          '<span><strong>חסרות תמונה:</strong> ' + (b.missingImageUrl || 0) + '</span>';

        if (!data.dryRun) {
          html += '<span><strong>תוקנו:</strong> ' + (data.repaired || 0) + '</span>' +
            '<span><strong>נכשלו:</strong> ' + (data.failed || 0) + '</span>';
        }
        html += '</div>';

        const repairedList = Array.isArray(data.repairedList) ? data.repairedList : [];
        if (!data.dryRun && repairedList.length > 0) {
          html += '<div style="margin-top:8px;"><strong>מתכונים שתוקנו (' + repairedList.length + '):</strong><ul style="margin:4px 0 0; padding-inline-start:20px; font-size:0.82rem;">';
          repairedList.slice(0, 25).forEach(function(item) {
            html += '<li>' + escapeRepairHtml(item.title) + ' (' + escapeRepairHtml(item.strategy) + ')</li>';
          });
          if (repairedList.length > 25) {
            html += '<li>...ועוד ' + (repairedList.length - 25) + ' מתכונים</li>';
          }
          html += '</ul></div>';
        }

        const unrecoverable = Array.isArray(data.unrecoverableList) ? data.unrecoverableList : [];
        if (unrecoverable.length > 0) {
          html += '<div style="margin-top:8px;"><strong>מתכונים שלא ניתנים לשחזור (' + unrecoverable.length + '):</strong><ul style="margin:4px 0 0; padding-inline-start:20px; font-size:0.82rem;">';
          unrecoverable.slice(0, 25).forEach(function(item) {
            html += '<li>' + escapeRepairHtml(item.title) + ' — ' + escapeRepairHtml(item.reason) + '</li>';
          });
          if (unrecoverable.length > 25) {
            html += '<li>...ועוד ' + (unrecoverable.length - 25) + ' מתכונים</li>';
          }
          html += '</ul></div>';
        }

        if (reportEl) {
          reportEl.innerHTML = html;
          reportEl.style.display = 'block';
        }
        showToast(data.dryRun ? 'בדיקת התמונות הושלמה' : 'תיקון התמונות הושלם');
      } catch (err) {
        const msg = err && err.message ? err.message : 'שגיאת רשת';
        if (statusEl) statusEl.textContent = 'שגיאה: ' + msg;
        showToast(msg, true);
      } finally {
        if (dryBtn) dryBtn.disabled = false;
        if (applyBtn) applyBtn.disabled = false;
      }
    }

    // Init on load
    window.onload = () => {
      applyAdminThemeFromStorage();
      initGrowthGuideState();
      if (adminToken) {
        document.getElementById('login-overlay').style.display = 'none';
        refreshAll();
      }
    };
  </script>
</body>
</html>
`;
}
