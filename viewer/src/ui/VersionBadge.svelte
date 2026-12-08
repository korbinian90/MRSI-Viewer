<script lang="ts">
  import { formatLoadReport, traceCount } from "../ingest/loadTrace";
  import { downloadBlob } from "./download";

  // Top-right version badge. Reads the compile-time constants baked in by
  // vite.config.ts (define block, see scripts/version.mjs). Hover reveals a
  // popover with commit, build date and, for a release, its release notes.
  //
  // A clean release build shows a plain badge; a non-release build (dev) or a
  // build made from a dirty working tree is tinted amber and labelled "dev" so
  // it is visually obvious the artifact is not a tagged release. A pull
  // request preview is labelled with its pull request instead.

  const version = __APP_VERSION__;
  const hash = __GIT_HASH__;
  const buildDate = __BUILD_DATE__;
  const dirty = __IS_DIRTY__;
  const isRelease = __IS_RELEASE__;

  /** Anything other than a clean release build is flagged as dev. */
  const isDev = !isRelease || dirty;
  const pr = __PREVIEW_PR__;
  const label = pr ? `v${version} PR ${pr}` : isDev ? `v${version} dev` : `v${version}`;
  const commitLine = `commit: ${hash}${dirty ? " (dirty)" : ""}`;

  const releaseNotes = `${__REPO_URL__}/releases/tag/v${version}`;

  // The MINC build is AGPL-3.0-or-later as a whole and links to its source
  // (AGPL section 13).
  const minc = __MINC__;
  const sourceUrl = __SOURCE_URL__;

  // Timing of the last loads, without file names, for a tester to send.
  let hasReport = $state(false);
  let reportNote = $state("");
  async function copyReport(): Promise<void> {
    const text = formatLoadReport(`${label}, ${commitLine}`);
    try {
      await navigator.clipboard.writeText(text);
      reportNote = "copied";
    } catch {
      downloadBlob(text, "load-report.txt");
      reportNote = "saved as load-report.txt";
    }
  }
</script>

<div
  class="version-badge"
  class:dev={isDev}
  role="group"
  onmouseenter={() => (hasReport = traceCount() > 0)}
  onfocusin={() => (hasReport = traceCount() > 0)}
>
  {#if minc}
    <a class="source-link" href={sourceUrl} target="_blank" rel="noopener noreferrer">Source</a>
  {/if}
  <button type="button" class="badge-label" aria-haspopup="true">{label}</button>
  <div class="popover" role="tooltip">
    {#if pr}
      <div class="meta">
        preview of <a href={`${__REPO_URL__}/pull/${pr}`} target="_blank" rel="noopener noreferrer">
          pull request {pr}
        </a>
      </div>
    {/if}
    <div class="meta">{commitLine}</div>
    <div class="meta">built: {buildDate}</div>
    {#if minc}
      <div class="meta">MINC build, licence AGPL-3.0-or-later; source: {sourceUrl}</div>
    {/if}
    {#if !isDev}
      <div class="meta"><a href={releaseNotes} target="_blank" rel="noopener noreferrer">release notes</a></div>
    {/if}
    {#if hasReport}
      <div class="meta">
        <button type="button" class="report" onclick={copyReport}>Copy load report</button>
        {reportNote}
      </div>
    {/if}
  </div>
</div>

<style>
  .version-badge {
    position: fixed;
    top: 0.5rem;
    right: 0.5rem;
    z-index: 9999;
    font-family: system-ui, sans-serif;
  }
  .source-link {
    margin-right: 0.4rem;
    font-size: 0.72rem;
    font-weight: 600;
    color: #5a86c2;
    text-decoration: underline;
  }
  .badge-label {
    display: inline-block;
    margin: 0;
    background: #f4f4f5;
    color: #222;
    border: 1px solid #ccc;
    border-radius: 5px;
    padding: 0.15rem 0.5rem;
    font-family: inherit;
    font-size: 0.72rem;
    font-weight: 600;
    letter-spacing: 0.02em;
    line-height: 1.2;
    cursor: default;
    user-select: none;
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
  }
  .badge-label:focus-visible {
    outline: 2px solid #5a86c2;
    outline-offset: 1px;
  }
  /* Dev / dirty build: amber tint so a non-release artifact stands out. */
  .version-badge.dev .badge-label {
    background: #fff4d6;
    color: #7a4b00;
    border-color: #e0b341;
  }

  /* Popover: hidden until hover/focus, anchored under the badge. */
  .popover {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    min-width: 16rem;
    max-width: 24rem;
    background: #ffffff;
    color: #222;
    border: 1px solid #ccc;
    border-radius: 6px;
    padding: 0.5rem 0.6rem;
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.3);
    font-size: 0.75rem;
    opacity: 0;
    visibility: hidden;
    transform: translateY(-3px);
    transition:
      opacity 0.12s ease,
      transform 0.12s ease,
      visibility 0.12s;
  }
  .version-badge:hover .popover,
  .version-badge:focus-within .popover {
    opacity: 1;
    visibility: visible;
    transform: translateY(0);
  }
  .popover .meta {
    font-family: ui-monospace, monospace;
    color: #444;
    line-height: 1.5;
  }
  /* Bridges the gap under the badge, so the pointer reaches the link. */
  .popover::before {
    content: "";
    position: absolute;
    top: -8px;
    left: 0;
    right: 0;
    height: 8px;
  }
  .popover a,
  .popover .report {
    color: #2f5f9e;
  }
  .popover .report {
    padding: 0;
    border: none;
    background: none;
    font: inherit;
    text-decoration: underline;
    cursor: pointer;
  }
</style>
