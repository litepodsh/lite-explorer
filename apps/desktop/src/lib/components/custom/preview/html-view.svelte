<script lang="ts">
  import { invoke } from "@tauri-apps/api/core";

  type Props = { source: string; path: string; trusted?: boolean; zoom?: number };
  let { source, path, trusted = false, zoom = 1 }: Props = $props();

  const document = $derived(`${source}<style>html { zoom: ${zoom}; }</style>`);

  // The page is served from its own scheme so it carries its own security policy:
  // a srcdoc frame would inherit the app's, which blocks every remote resource.
  let url = $state("");
  let request = 0;

  $effect(() => {
    const html = document;
    const current = ++request;
    void invoke<string>("html_preview_url", { path, html, trusted }).then(
      (next) => {
        if (current === request) url = next;
      },
      () => {},
    );
  });
</script>

{#if url}
  <iframe
    title="HTML preview"
    sandbox=""
    src={url}
    class="h-full w-full border-0 bg-white"></iframe>
{:else}
  <div class="h-full w-full bg-white"></div>
{/if}
