<script lang="ts">
  import { openUrl } from '@tauri-apps/plugin-opener';
  import AddonGamesBadge from '#lib/components/addons/AddonGamesBadge.svelte';
  import { addonsHost, isNewerVersion, type DiscoverAddon, type InstalledAddon } from '#lib/plugins/host.svelte.js';

  interface Props {
    addons: DiscoverAddon[];
    installed: InstalledAddon[];
    onInstall: (id: string) => void | Promise<void>;
  }

  let { addons, installed, onInstall }: Props = $props();

  function installedVersion(id: string): string | null {
    return installed.find((addon) => addon.id === id)?.version ?? null;
  }

  function safeHttpsUrl(url: string): string | null {
    try {
      const parsed = new URL(url);
      return parsed.protocol === 'https:' ? parsed.href : null;
    } catch {
      return null;
    }
  }
</script>

{#if addons.length === 0}
  <div class="empty">No registry results yet.</div>
{:else}
  <div class="list">
    {#each addons as addon (addon.id)}
      {@const safeRepo = safeHttpsUrl(addon.repoUrl)}
      {@const busy = addonsHost.isBusy(addon.id)}
      <article class="ec-panel card">
        <header class="head">
          <h3>{addon.name} &lt;{addon.latestVersion}&gt;</h3>
          <div class="badges">
            <AddonGamesBadge games={addon.games} />
            <span class="badge {addon.trust === 'verified' ? 'badge-ok' : 'badge-unverified'}">{addon.trust}</span>
          </div>
        </header>
        <p class="meta">{addon.id}</p>
        <p class="meta">by {addon.author}</p>
        {#if safeRepo}
          <button class="repo-link" type="button" onclick={() => void openUrl(safeRepo)}>{safeRepo}</button>
        {/if}
        <p class="desc">[{addon.description}]</p>
        <div class="actions">
          {#if !addon.compatible}
            <button class="btn btn-primary" disabled type="button">Incompatible</button>
          {:else if installedVersion(addon.id) === null}
            <button class="btn btn-primary" disabled={busy} onclick={() => onInstall(addon.id)} type="button">
              {busy ? 'Installing…' : 'Install'}
            </button>
          {:else if isNewerVersion(addon.latestVersion, installedVersion(addon.id) ?? '')}
            <button class="btn btn-primary" disabled={busy} onclick={() => onInstall(addon.id)} type="button">
              {busy ? 'Updating…' : `Update to ${addon.latestVersion}`}
            </button>
            <span class="meta">installed v{installedVersion(addon.id)}</span>
          {:else}
            <button class="btn btn-primary" disabled type="button">Installed</button>
          {/if}
        </div>
      </article>
    {/each}
  </div>
{/if}

<style>
  .empty {
    font-size: 12px;
    color: var(--c-accent);
    padding: 10px;
    border: 1px dashed color-mix(in srgb, var(--c-accent) 35%, transparent);
  }
  .list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .card {
    padding: 10px;
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 4px;
  }
  .badges {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
  }
  h3 {
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.02em;
  }
  .meta {
    font-size: 11px;
    color: var(--c-accent);
    margin-top: 2px;
  }
  .desc {
    margin-top: 6px;
    font-size: 11px;
    color: var(--c-primary);
  }
  .repo-link {
    display: inline-block;
    margin-top: 4px;
    padding: 0;
    border: none;
    background: none;
    font-size: 10px;
    color: #9ecdf1;
    text-align: left;
    cursor: pointer;
    word-break: break-all;
  }
  .repo-link:hover {
    color: #c2e4fb;
    text-decoration: underline;
  }
  /* Unverified trust state has no shared badge variant (amber is a distinct
     third state alongside the shared ok/bad/neutral pills). */
  .badge-unverified {
    color: #f0c77f;
    border-color: color-mix(in srgb, #f0c77f 45%, transparent);
    background: color-mix(in srgb, #f0c77f 14%, transparent);
  }
  .actions {
    margin-top: 8px;
  }
</style>
