<script lang="ts">
  // The pill button of the control rows; `active` marks an option that is on.
  import type { Snippet } from "svelte";
  import type { HTMLButtonAttributes } from "svelte/elements";

  let { active = false, children, ...rest }: HTMLButtonAttributes & { active?: boolean; children?: Snippet } = $props();
</script>

<button type="button" class="toggle-btn" class:active {...rest}>{@render children?.()}</button>

<style>
  /* Unified pill-button styling. */
  .toggle-btn {
    background: #222;
    color: #bbb;
    border: 1px solid #333;
    padding: 0.25rem 0.6rem;
    border-radius: 4px;
    font: inherit;
    cursor: pointer;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    font-size: 0.72rem;
    line-height: 1.1;
    user-select: none;
  }
  .toggle-btn:hover {
    color: #fff;
    border-color: #555;
  }
  .toggle-btn.active {
    background: #335;
    color: #fff;
    border-color: #5a86c2;
  }
  .toggle-btn:focus-visible {
    outline: 1px solid #5a86c2;
    outline-offset: 1px;
  }
  .toggle-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .toggle-btn:disabled:hover {
    color: #bbb;
    border-color: #333;
  }
</style>
