/**
 * Styles shared by every settings section. Rows use Tabby's own `.form-line`
 * layout (title left, control right) so the page matches the rest of Tabby on
 * both Bootstrap 4 and Bootstrap 5 builds.
 */
export const SECTION_STYLES = `
  :host { display: block; }
  .group-title {
    margin: 1.75rem 0 0.25rem;
    font-size: 1rem;
    font-weight: 600;
  }
  .group-title:first-child { margin-top: 0.5rem; }
  .form-line { min-height: 52px; gap: 1rem; }
  .form-line .header { min-width: 0; }
  .form-line .header .description { max-width: 36rem; }
  .form-line > .form-control,
  .form-line > .input-group,
  .form-line > select.form-control { width: 14rem; flex: 0 0 14rem; }
  .form-line.sub { padding-left: 1.5rem; }
  .is-off { opacity: 0.45; pointer-events: none; }
  .unit-input { display: flex; align-items: center; gap: 0.5rem; width: 14rem; flex: 0 0 14rem; }
  .unit-input .form-control { flex: 1 1 auto; min-width: 0; }
  .unit-input .unit { opacity: 0.6; font-size: 0.85em; min-width: 1.75rem; }
  .callout {
    margin: 0.25rem 0 0.75rem;
    padding: 0.6rem 0.85rem;
    border-radius: 6px;
    font-size: 13px;
    border: 1px solid rgba(255, 193, 7, 0.45);
    background: rgba(255, 193, 7, 0.08);
  }
  .callout.info { border-color: rgba(128, 128, 128, 0.3); background: rgba(128, 128, 128, 0.08); }
  .callout ul { margin: 0.25rem 0 0; padding-left: 1.1rem; }
  .box {
    border: 1px solid rgba(128, 128, 128, 0.25);
    border-radius: 6px;
    padding: 0.85rem 1rem;
  }
  .row-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; }
  .btn { white-space: nowrap; }
  .mono { font-family: var(--bs-font-monospace, monospace); }
  .muted { opacity: 0.6; }
  .tag {
    display: inline-block;
    padding: 0.05rem 0.45rem;
    border-radius: 999px;
    font-size: 0.75em;
    border: 1px solid rgba(128, 128, 128, 0.4);
    vertical-align: middle;
  }
`;
