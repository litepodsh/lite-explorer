<script lang="ts">
  import type { Snippet } from "svelte";

  const glyphs = {
    loading: ["10101"],
    folder: [
      "11110000000",
      "10011111111",
      "10000100001",
      "10000100001",
      "10000000001",
      "10000100001",
      "11111111111",
    ],
    connection: [
      "11110001111",
      "10010001001",
      "10010101001",
      "11110001111",
      "00001010000",
      "00000100000",
      "00001010000",
    ],
    file: [
      "111111000",
      "100001100",
      "100001010",
      "100001111",
      "100010001",
      "100010001",
      "100000001",
      "100010001",
      "111111111",
    ],
  };

  let { kind, title, detail, children }: {
    kind: keyof typeof glyphs;
    title: string;
    detail?: string;
    children?: Snippet;
  } = $props();
  const glyph = $derived(glyphs[kind]);
</script>

<section class="pane-status" aria-live="polite">
  <div class="status-content">
    <div class="status-board" aria-hidden="true">
      <div class="status-glyph" class:loading={kind === "loading"} style:--columns={glyph[0].length}>
        {#each glyph as row, y}
          {#each row as pixel, x}
            {#if pixel === "1"}<i style:grid-area={`${y + 1} / ${x + 1}`}></i>{/if}
          {/each}
        {/each}
      </div>
    </div>
    <h1>{title}</h1>
    {#if detail}<p>{detail}</p>{/if}
    {#if children}<div class="status-actions">{@render children()}</div>{/if}
  </div>
</section>

<style>
  .pane-status {
    display: flex;
    flex: 1;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    overflow: auto;
    padding: 16px;
    background: var(--app-bg);
    text-align: center;
  }
  .status-content {
    width: min(100%, 26rem);
    margin: auto;
  }
  .status-board {
    --cell: 8px;
    position: relative;
    display: grid;
    width: min(100%, 20rem);
    height: 104px;
    margin: 0 auto 12px;
    place-items: center;
  }
  .status-board::before {
    position: absolute;
    inset: 0;
    background-color: var(--app-hover);
    background-image:
      linear-gradient(to right, var(--app-bg) 1px, transparent 1px),
      linear-gradient(to bottom, var(--app-bg) 1px, transparent 1px);
    background-size: var(--cell) var(--cell);
    background-position: center;
    mask-image: radial-gradient(ellipse at center, #000 36%, transparent 72%);
    content: "";
  }
  .status-glyph {
    position: relative;
    display: grid;
    grid-template-columns: repeat(var(--columns), var(--cell));
    grid-auto-rows: var(--cell);
  }
  .status-glyph i {
    margin: 1px 0 0 1px;
    background: var(--app-accent);
  }
  .loading i {
    animation: loading-pixel 1.2s steps(2, jump-none) infinite;
  }
  .loading i:nth-child(2) { animation-delay: 150ms; }
  .loading i:nth-child(3) { animation-delay: 300ms; }
  @keyframes loading-pixel { 50% { opacity: 0.25; } }

  h1 {
    margin: 0;
    color: var(--app-fg);
    font-size: 22px;
    font-weight: 600;
    letter-spacing: -0.035em;
    line-height: 1.15;
    overflow-wrap: anywhere;
  }
  p {
    margin: 12px 0 0;
    padding-top: 12px;
    border-top: 1px solid var(--app-border);
    color: var(--app-fg-muted);
    font: 12px/1.5 var(--app-font-mono);
    overflow-wrap: anywhere;
  }
  .status-actions {
    display: flex;
    justify-content: center;
    margin-top: 14px;
  }
  .status-actions :global(button) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 28px;
    padding: 4px 10px;
    border: 1px solid var(--app-border-strong);
    border-radius: 4px;
    color: var(--app-fg);
    font: 12px/1.4 var(--app-font-mono);
  }
  .status-actions :global(button:hover:not(:disabled)) { background: var(--app-hover-strong); }
  .status-actions :global(button:focus-visible) { outline-offset: 2px; }
  .status-actions :global(button:disabled) { color: var(--app-fg-muted); }

  @media (prefers-reduced-motion: reduce) {
    .loading i { animation: none; }
  }
</style>
