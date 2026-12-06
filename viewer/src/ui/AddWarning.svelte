<script lang="ts">
  // Asks before files of what looks like another acquisition are added to the study.
  let {
    reason,
    onconfirm,
    oncancel,
  }: {
    /** Why the added files look like another acquisition. */
    reason: string;
    onconfirm: () => void;
    oncancel: () => void;
  } = $props();
</script>

<div class="add-warn" role="alert">
  <p>⚠ This looks like a different acquisition.</p>
  <p class="reason">{reason}</p>
  <div class="add-warn-actions">
    <button type="button" class="confirm" onclick={onconfirm}>Add anyway</button>
    <button type="button" onclick={oncancel}>Cancel</button>
  </div>
</div>

<style>
  .add-warn {
    margin-top: 0.6rem;
    border: 1px solid #7a5a1f;
    background: #2a2310;
    border-radius: 6px;
    padding: 0.5rem 0.75rem;
    font-size: 0.85rem;
  }
  .add-warn p {
    margin: 0 0 0.35rem;
  }
  .add-warn .reason {
    color: #cba;
    font-size: 0.8rem;
  }
  .add-warn-actions {
    display: flex;
    gap: 0.5rem;
  }
  .add-warn-actions button {
    background: #222;
    color: #ddd;
    border: 1px solid #444;
    border-radius: 4px;
    padding: 0.2rem 0.7rem;
    font: inherit;
    font-size: 0.8rem;
    cursor: pointer;
  }
  .add-warn-actions button.confirm {
    background: #3a2f12;
    border-color: #8a6a2a;
    color: #f1d9a0;
  }
  .add-warn-actions button:hover {
    border-color: #777;
  }
</style>
