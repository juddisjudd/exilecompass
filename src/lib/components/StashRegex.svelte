<script lang="ts">
  import { onMount } from 'svelte';
  import { m } from '#lib/paraglide/messages.js';
  import {
    builder,
    initBuilder,
    resetAll,
    doImport,
    saveFavorite,
    deleteFavorite,
    applyFavorite,
    toggleCondition,
    conditionGroupOf,
    findCondition,
    setConditionValue,
    removeConditionAt,
    addGroup,
    removeGroup,
    toggleArrayCondition,
    arrayCondition,
    setArrayValue,
  } from '#lib/regex/builderState.svelte.js';
  import type { Category } from '#lib/regex/settings.js';
  import type { SelectOption } from '#lib/regex/types.js';
  import { VENDOR_OPTIONS, VENDOR_SECTIONS } from '#lib/regex/vendorOptions.js';
  import { itemModKey } from '#lib/regex/generators/item.js';

  onMount(() => {
    initBuilder();
  });

  let copied = $state(false);
  let importText = $state('');
  let showSaveFav = $state(false);
  let favName = $state('');
  let affixFilter = $state('');
  let itemBaseFilter = $state('');
  let itemModFilter = $state('');
  // Top-level view: the four build categories, or the saved-regex library.
  let view = $state<'build' | 'favorites'>('build');
  let copiedFavId = $state<number | null>(null);

  const CATEGORIES: { id: Category; label: () => string }[] = [
    { id: 'vendor', label: () => m.regex_cat_vendor() },
    { id: 'waystone', label: () => m.regex_cat_waystone() },
    { id: 'tablet', label: () => m.regex_cat_tablet() },
    { id: 'relic', label: () => m.regex_cat_relic() },
    { id: 'item', label: () => m.regex_cat_item() },
  ];

  // A distinct accent color per group, cycled so each group (in the bar, its
  // palette badges, and its selected rows) is recognizable beyond just its number.
  const GROUP_COLORS = [
    '#f2c14e', // gold
    '#6cc4f5', // sky
    '#7fd88a', // green
    '#d98cf0', // violet
    '#f3917a', // coral
    '#5fd0c2', // teal
    '#f0a3c8', // pink
    '#c4b86a', // olive
  ];
  const groupColor = (i: number) => GROUP_COLORS[((i % GROUP_COLORS.length) + GROUP_COLORS.length) % GROUP_COLORS.length];

  const assembled = $derived(builder.result);
  const charCount = $derived(assembled.length);
  const charOver = $derived(charCount > 250);
  const charWarn = $derived(charCount >= 200 && !charOver);
  const LIST_CAP = 120;

  const flatItemBases = $derived(
    (builder.itemBasetypes ?? []).flatMap((b) =>
      b.items.map((item) => ({ baseType: b.name, item, search: `${b.name} ${item}`.toLowerCase() })),
    ),
  );
  const filteredItemBases = $derived.by(() => {
    const q = itemBaseFilter.trim().toLowerCase();
    return q ? flatItemBases.filter((e) => e.search.includes(q)) : flatItemBases;
  });
  const visibleItemBases = $derived(filteredItemBases.slice(0, LIST_CAP));

  // Reset the affix filter when switching categories.
  let lastCat: Category = builder.category;
  $effect(() => {
    if (builder.category !== lastCat) {
      lastCat = builder.category;
      affixFilter = '';
    }
  });

  async function copy() {
    if (!assembled) return;
    await navigator.clipboard.writeText(assembled);
    copied = true;
    setTimeout(() => (copied = false), 1500);
  }

  function loadImport() {
    doImport(importText);
    importText = '';
  }

  function confirmSaveFav() {
    saveFavorite(favName);
    favName = '';
    showSaveFav = false;
  }

  async function copyFav(fav: { id: number; regex: string }) {
    await navigator.clipboard.writeText(fav.regex);
    copiedFavId = fav.id;
    setTimeout(() => (copiedFavId = null), 1500);
  }

  // Affixes whose leading slot is a range expose a numeric minimum threshold
  // input. Waystone/tablet names are parsed at runtime and mark ranges `##`;
  // relic names come pre-baked from poe.re and use a single `#` for both.
  const LEADING_RANGE = /^#{1,2}%/;
  function hasRange(o: { name: string; ranges: number[][] }): boolean {
    return LEADING_RANGE.test(o.name) && o.ranges.length > 0 && o.ranges[0][0] > 0;
  }
  function affixLabel(o: { name: string; ranges: number[][] }): string {
    const d = o.name.replace(/\|/g, ' • ');
    return hasRange(o) ? d.replace(/^#{1,2}/, '') : d.replace(/##/g, '#');
  }

  function filtered<T extends { name: string }>(list: T[]): T[] {
    const q = affixFilter.trim().toLowerCase();
    if (!q) return list;
    return list.filter((o) => o.name.toLowerCase().includes(q));
  }

  function matchesText(text: string, query: string): boolean {
    const q = query.trim().toLowerCase();
    return q === '' || text.toLowerCase().includes(q);
  }
</script>

<div class="regex-builder">
  <!-- Category selector -->
  <div class="cat-tabs" role="tablist" aria-label="Item categories">
    {#each CATEGORIES as cat (cat.id)}
      <button
        class="cat-tab"
        class:active={view === 'build' && builder.category === cat.id}
        onclick={() => {
          builder.category = cat.id;
          view = 'build';
        }}
        type="button"
      >{cat.label()}</button>
    {/each}
    <button
      class="cat-tab cat-tab-fav"
      class:active={view === 'favorites'}
      onclick={() => (view = 'favorites')}
      title={m.regex_favorites()}
      aria-label={m.regex_favorites()}
      type="button"
    >
      <span class="star">★</span>
      {#if builder.favorites.length > 0}<span class="badge badge-neutral fav-count">{builder.favorites.length}</span>{/if}
    </button>
  </div>

  {#if view === 'favorites'}
    <!-- Saved regex library -->
    <div class="options-panel fav-panel ec-panel">
      {#if builder.favorites.length === 0}
        <span class="empty-hint">{m.regex_no_favorites()}</span>
      {:else}
        {#each builder.favorites as fav (fav.id)}
          <div class="fav-item ec-panel">
            <div class="fav-item-head">
              <span class="fav-cat">{fav.category}</span>
              <span class="fav-item-name">{fav.name}</span>
              <div class="fav-item-actions">
                <button
                  class="act-btn"
                  class:copied={copiedFavId === fav.id}
                  onclick={() => copyFav(fav)}
                  title={m.regex_copy()}
                >
                  {#if copiedFavId === fav.id}<span class="copied-check">✓</span>{:else}
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
                  {/if}
                </button>
                <button
                  class="mini-btn"
                  onclick={() => {
                    applyFavorite(fav);
                    view = 'build';
                  }}
                >{m.regex_fav_load()}</button>
                <button class="act-btn act-clear" onclick={() => deleteFavorite(fav.id)} title="Delete">
                  ✕
                </button>
              </div>
            </div>
            <code class="fav-item-regex">{fav.regex}</code>
          </div>
        {/each}
      {/if}
    </div>
  {:else}
    <!-- Output -->
    <div class="output-section ec-panel">
      <code class="output-text" class:empty={!assembled}>{assembled || m.regex_placeholder_output()}</code>
      <div class="output-actions">
        <button class="act-btn" class:copied onclick={copy} disabled={!assembled} title={m.regex_copy()}>
          {#if copied}<span class="copied-check">✓</span>{:else}
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
          {/if}
        </button>
        <button
          class="act-btn act-save"
          onclick={() => (showSaveFav = !showSaveFav)}
          disabled={!assembled}
          title={m.regex_save_fav()}
        >★</button>
        <div class="char-bar">
          <div class="char-track">
            <div
              class="char-fill"
              class:warn={charWarn}
              class:over={charOver}
              style="width: {Math.min((charCount / 250) * 100, 100)}%"
            ></div>
          </div>
          <span class="char-label" class:warn={charWarn} class:over={charOver}>
            {charCount}/250{charOver ? ` (+${charCount - 250})` : ''}
          </span>
        </div>
        <button class="reset-btn" onclick={resetAll} title={m.regex_reset()}>
          <span class="reset-icon" aria-hidden="true">↺</span>
          {m.action_reset()}
        </button>
      </div>
      {#if showSaveFav}
        <div class="fav-save-inline">
          <input
            class="mini-input"
            bind:value={favName}
            placeholder={m.regex_fav_name_placeholder()}
            spellcheck="false"
            onkeydown={(e) => e.key === 'Enter' && confirmSaveFav()}
          />
          <button class="mini-btn" onclick={confirmSaveFav} disabled={!assembled}>
            {m.regex_save_fav()}
          </button>
          <button class="mini-btn" onclick={() => (showSaveFav = false)}>✕</button>
        </div>
      {/if}
    </div>

    {#if builder.category !== 'item'}
    <!-- Group bar: same group = OR, separate groups = AND (the "AND" chips show
         this; the ? tooltip spells it out). -->
    <div class="group-bar">
      <span class="section-label">{m.regex_groups()}</span>
      <div class="group-chips">
        {#each builder.groups as g, gi (g.id)}
          {#if gi > 0}<span class="group-and" aria-hidden="true">AND</span>{/if}
          <div class="group-chip" class:active={builder.activeGroup === gi} style="--g: {groupColor(gi)}">
            <button class="group-chip-sel" onclick={() => (builder.activeGroup = gi)} type="button">
              {gi + 1}{#if g.conditions.length}<span class="badge badge-neutral group-chip-count">{g.conditions.length}</span>{/if}
            </button>
            <button class="group-chip-x" onclick={() => removeGroup(gi)} type="button" title={m.regex_group_remove()}>✕</button>
          </div>
        {/each}
        <button class="group-add" onclick={addGroup} type="button" title={m.regex_group_add()}>＋</button>
      </div>
      <button class="group-help" type="button" aria-label={m.regex_groups_help()}>
        ?
        <span class="group-help-tip ec-panel">{m.regex_groups_help()}</span>
      </button>
    </div>
    {#if builder.groups[builder.activeGroup]?.conditions.length}
      <div class="active-conditions" style="--g: {groupColor(builder.activeGroup)}">
        {#each builder.groups[builder.activeGroup].conditions as c, ci (c.id)}
          <span class="cond-chip">
            <span class="cond-label">{affixLabel(c)}</span>
            <button onclick={() => removeConditionAt(builder.activeGroup, ci)} title={m.regex_group_remove()}>✕</button>
          </span>
        {/each}
      </div>
    {/if}
    {/if}

    <!-- Options -->
    <div class="options-panel ec-panel">
      {#if !builder.loaded}
        <span class="empty-hint">{m.regex_loading()}</span>
      {:else if builder.category === 'vendor'}
        {@render vendorPanel()}
      {:else if builder.category === 'waystone'}
        {@render waystonePanel()}
      {:else if builder.category === 'tablet'}
        {@render tabletPanel()}
      {:else if builder.category === 'relic'}
        {@render relicPanel()}
      {:else}
        {@render itemPanel()}
      {/if}
    </div>

    <!-- Custom text + excludes + import -->
    <div class="bottom-section">
      <div class="row-head">
        <span class="section-label">{m.regex_exclude_text()}</span>
      </div>
      <input
        class="custom-input"
        value={builder.settings[builder.category].resultSettings.excludeKeywords}
        oninput={(e) =>
          (builder.settings[builder.category].resultSettings.excludeKeywords = e.currentTarget.value)}
        placeholder={m.regex_exclude_placeholder()}
        spellcheck="false"
      />
      <div class="row-head">
        <span class="section-label">{m.regex_custom_text()}</span>
      </div>
      <input
        class="custom-input"
        value={builder.settings[builder.category].resultSettings.customText}
        oninput={(e) =>
          (builder.settings[builder.category].resultSettings.customText = e.currentTarget.value)}
        placeholder={m.regex_custom_placeholder()}
        spellcheck="false"
      />
      <div class="import-bar">
        <input
          class="custom-input"
          bind:value={importText}
          placeholder={m.regex_import_placeholder()}
          spellcheck="false"
          onkeydown={(e) => e.key === 'Enter' && loadImport()}
        />
        <button class="mini-btn" onclick={loadImport} disabled={!importText.trim()}>
          {m.regex_import_load()}
        </button>
      </div>
      <span class="import-hint">{builder.importNote || m.regex_import_hint()}</span>
    </div>
  {/if}
</div>

<!-- ────────────────────────── Reusable snippets ────────────────────────── -->

{#snippet check(obj: Record<string, unknown>, key: string, label: string)}
  <label class="opt" class:on={obj[key] as boolean}>
    <input
      type="checkbox"
      checked={obj[key] as boolean}
      onchange={(e) => (obj[key] = e.currentTarget.checked)}
    />
    <span>{label}</span>
  </label>
{/snippet}

{#snippet affixSearch()}
  <input class="custom-input" bind:value={affixFilter} placeholder="Filter mods…" spellcheck="false" />
{/snippet}

<!-- A toggleable palette option. Clicking adds it to the active group (or moves
     it here from another group); a badge shows which group it's in. -->
{#snippet paletteItem(opt: { id: number; name: string; regex: string; ranges: number[][] }, showRange: boolean)}
  {@const gi = conditionGroupOf(opt.id)}
  {@const sel = gi >= 0}
  {@const cond = sel ? findCondition(opt.id) : undefined}
  <div class="affix-row" class:active={sel} style={sel ? `--g: ${groupColor(gi)}` : undefined}>
    {#if showRange && hasRange(opt) && cond}
      <input
        class="affix-val"
        type="text"
        placeholder={`${opt.ranges[0][0]}-${opt.ranges[0][1]}`}
        value={cond.value ?? ''}
        onclick={(e) => e.stopPropagation()}
        oninput={(e) =>
          setConditionValue(opt.id, e.currentTarget.value ? Number(e.currentTarget.value) : null)}
      />
    {/if}
    <button class="affix-name" type="button" onclick={() => toggleCondition(opt)}>
      {affixLabel(opt)}
    </button>
    {#if sel}<span class="badge badge-neutral grp-badge" style="--g: {groupColor(gi)}">{gi + 1}</span>{/if}
  </div>
{/snippet}

{#snippet affixGroupList(list: { id: number; name: string; regex: string; ranges: number[][] }[])}
  <div class="affix-list">
    {#each filtered(list) as opt (opt.id)}
      {@render paletteItem(opt, true)}
    {/each}
  </div>
{/snippet}

<!-- Plain (ungrouped) list for waystone "unwanted" exclusions. -->
{#snippet unwantedList(list: { id: number; name: string; regex: string; ranges: number[][] }[], arr: SelectOption[])}
  <div class="affix-list">
    {#each filtered(list) as opt (opt.id)}
      {@const sel = arrayCondition(arr, opt.id)}
      <div class="affix-row" class:excluded={!!sel}>
        {#if hasRange(opt) && sel}
          <input
            class="affix-val"
            type="text"
            placeholder={`${opt.ranges[0][0]}-${opt.ranges[0][1]}`}
            value={sel.value ?? ''}
            onclick={(e) => e.stopPropagation()}
            oninput={(e) =>
              setArrayValue(arr, opt.id, e.currentTarget.value ? Number(e.currentTarget.value) : null)}
          />
        {/if}
        <button class="affix-name" type="button" onclick={() => toggleArrayCondition(arr, opt)}>
          {affixLabel(opt)}
        </button>
      </div>
    {/each}
  </div>
{/snippet}

<!-- ────────────────────────── Vendor ────────────────────────── -->
{#snippet vendorPanel()}
  {@const v = builder.settings.vendor}
  {@const q = affixFilter.trim().toLowerCase()}
  {@render affixSearch()}
  <div class="opt-grid">
    {#each VENDOR_SECTIONS as section (section)}
      {@const opts = VENDOR_OPTIONS.filter((o) => o.section === section && o.label.toLowerCase().includes(q))}
      {#if opts.length}
        <div class="opt-group">
          <p class="group-label">{section}</p>
          {#each opts as o (o.id)}
            {@render paletteItem({ id: o.id, name: o.label, regex: o.regex, ranges: [] }, false)}
          {/each}
        </div>
      {/if}
    {/each}
    <div class="opt-group">
      <p class="group-label">Item level</p>
      <div class="minmax">
        <label>Min<input type="number" min="0" max="100" bind:value={v.itemLevel.min} /></label>
        <label>Max<input type="number" min="0" max="100" bind:value={v.itemLevel.max} /></label>
      </div>
      <p class="group-label">Character level</p>
      <div class="minmax">
        <label>Min<input type="number" min="0" max="100" bind:value={v.characterLevel.min} /></label>
        <label>Max<input type="number" min="0" max="100" bind:value={v.characterLevel.max} /></label>
      </div>
    </div>
  </div>
{/snippet}

<!-- ────────────────────────── Waystone ────────────────────────── -->
{#snippet waystonePanel()}
  {@const w = builder.settings.waystone}
  <div class="opt-grid">
    <div class="opt-group">
      <p class="group-label">Tier</p>
      <div class="minmax">
        <label>Min<input type="number" min="1" max="16" bind:value={w.tier.min} /></label>
        <label>Max<input type="number" min="1" max="16" bind:value={w.tier.max} /></label>
      </div>
      <p class="group-label">Quantity &amp; yield (min %)</p>
      <label class="kv">IIQ<input type="text" bind:value={w.itemQuantity} /></label>
      <label class="kv">IIR<input type="text" bind:value={w.itemRarity} /></label>
      <label class="kv">Drop chance<input type="text" bind:value={w.waystoneDropChance} /></label>
      <label class="kv">Magic monsters<input type="text" bind:value={w.magicMonsters} /></label>
      <label class="kv">Rare monsters<input type="text" bind:value={w.rareMonsters} /></label>
      <p class="group-label">State</p>
      {@render check(w.state, 'corrupted', 'Corrupted')}
      {@render check(w.state, 'uncorrupted', 'Uncorrupted')}
      {@render check(w.state, 'delirious', 'Delirious')}
      {@render check(w.modifier, 'round10', 'Round down to nearest 10 (shorter)')}
    </div>

    <div class="opt-group opt-group-wide">
      <p class="group-label">Wanted mods</p>
      {@render affixSearch()}
      {@render affixGroupList(builder.waystoneAffixes)}
    </div>

    <div class="opt-group opt-group-wide">
      <p class="group-label">Unwanted mods (excluded)</p>
      {@render unwantedList(builder.waystoneAffixes, w.modifier.unwantedMods)}
    </div>
  </div>
{/snippet}

<!-- ────────────────────────── Tablet ────────────────────────── -->
{#snippet tabletPanel()}
  {@const t = builder.settings.tablet}
  <div class="opt-grid">
    <div class="opt-group">
      <p class="group-label">Rarity</p>
      {@render check(t.rarity, 'normal', 'Normal')}
      {@render check(t.rarity, 'magic', 'Magic')}
      <p class="group-label">Type</p>
      {@render check(t.type, 'breach', 'Breach')}
      {@render check(t.type, 'delirium', 'Delirium')}
      {@render check(t.type, 'irradiated', 'Irradiated')}
      {@render check(t.type, 'expedition', 'Expedition')}
      {@render check(t.type, 'ritual', 'Ritual')}
      {@render check(t.type, 'overseer', 'Overseer')}
      <p class="group-label">Uses remaining</p>
      {@render check(t.modifier, 'usesRemaining', 'Filter by uses remaining')}
      <label class="kv">Min uses<input type="number" min="1" max="18" bind:value={t.modifier.numUsesRemaining} /></label>
      {@render check(t.modifier, 'round10', 'Round down to nearest 10 (shorter)')}
    </div>

    <div class="opt-group opt-group-wide">
      <p class="group-label">Modifiers</p>
      {@render affixSearch()}
      {@render affixGroupList(builder.tabletAffixes)}
    </div>
  </div>
{/snippet}

<!-- ────────────────────────── Relic ────────────────────────── -->
{#snippet relicPanel()}
  <div class="opt-grid">
    <div class="opt-group opt-group-wide">
      {@render affixSearch()}
      <p class="group-label">Prefixes</p>
      {@render affixGroupList(builder.relicPrefixes)}
    </div>
    <div class="opt-group opt-group-wide">
      <p class="group-label">Suffixes</p>
      {@render affixGroupList(builder.relicSuffixes)}
    </div>
  </div>
{/snippet}

<!-- ────────────────────────── Item (rare mods) ────────────────────────── -->
{#snippet itemPanel()}
  {@const s = builder.settings.item}
  {@const data = builder.itemRegex}
  {@const bases = builder.itemBasetypes}
  {#if !data || !bases}
    <span class="empty-hint">{m.regex_loading()}</span>
  {:else}
    {@const base = s.base}
    {@const entry = base ? data.find((e) => e.basetype === base.baseType) : undefined}
    <div class="opt-grid">
      <div class="opt-group opt-group-wide">
        <p class="group-label">Item base</p>
        <input class="custom-input" bind:value={itemBaseFilter} placeholder="Search item base…" spellcheck="false" />
        <div class="item-list">
          {#each visibleItemBases as e (e.baseType + '::' + e.item)}
            <button
              type="button"
              class="item-row"
              class:on={base?.baseType === e.baseType && base?.item === e.item}
              onclick={() => (s.base = { baseType: e.baseType, item: e.item })}
            >{e.item} <span class="item-sub">— {e.baseType}</span></button>
          {/each}
          {#if filteredItemBases.length > LIST_CAP}
            <span class="empty-hint">Showing {LIST_CAP} of {filteredItemBases.length} — type to filter</span>
          {/if}
        </div>
      </div>

      {#if base && entry}
        <div class="opt-group opt-group-wide">
          <p class="group-label">Mods — {base.item} ({base.baseType})</p>
          <div class="seg-row">
            <button class="seg-btn" class:active={s.matchAnyMod} onclick={() => (s.matchAnyMod = true)} type="button">Match any</button>
            <button class="seg-btn" class:active={!s.matchAnyMod} onclick={() => (s.matchAnyMod = false)} type="button">Match all</button>
          </div>
          <input class="custom-input" bind:value={itemModFilter} placeholder="Filter mods…" spellcheck="false" />
          {#each entry.categoryRegex.filter((c) => c.category !== 'corrupted' && c.category !== 'unique') as cat (cat.category)}
            {@const list = cat.modifiers.filter((mod) => matchesText(mod.desc, itemModFilter) || mod.affixes.some((a) => matchesText(a.name, itemModFilter)))}
            {#if list.length}
              <p class="group-label">{cat.category === 'prefix' ? 'Prefixes' : cat.category === 'suffix' ? 'Suffixes' : cat.category}</p>
              <div class="item-list item-list-tall">
                {#each list as mod (mod.desc)}
                  {@const key = itemModKey(base.baseType, cat.category, mod)}
                  {@const checked = !!s.selected[key]}
                  {@const editable = [...mod.before, ...mod.on, ...mod.after]}
                  <div class="item-mod">
                    <label class="opt" class:on={checked}>
                      <input type="checkbox" {checked} onchange={(e) => (s.selected[key] = e.currentTarget.checked)} />
                      <span>{mod.desc}</span>
                    </label>
                    {#if checked}
                      {#if editable.length}
                        <div class="item-vals">
                          {#each mod.stats as stat, i (i)}
                            {#if editable.includes(i)}
                              <input
                                class="item-val"
                                type="text"
                                placeholder={`${stat.min}-${stat.max}`}
                                value={s.values[key]?.[i] ?? ''}
                                oninput={(e) => ((s.values[key] ??= {})[i] = e.currentTarget.value)}
                              />
                            {/if}
                          {/each}
                        </div>
                      {/if}
                      <div class="item-tiers">
                        {#each [...mod.affixes].reverse() as a, i (`${i}:${a.name}`)}
                          <span><b>T{i + 1}</b> {a.name}</span>
                        {/each}
                      </div>
                    {/if}
                  </div>
                {/each}
              </div>
            {/if}
          {/each}
        </div>
      {/if}
    </div>
  {/if}
{/snippet}

<style>
  .regex-builder {
    /* Green used to flag selected/active options at a glance. */
    --c-on: var(--c-success);
    display: flex;
    flex-direction: column;
    gap: 6px;
    height: 100%;
    min-height: 0;
    overflow: hidden;
  }

  /* Category tabs */
  .cat-tabs {
    display: grid;
    grid-template-columns: repeat(5, 1fr) auto;
    gap: 3px;
    flex-shrink: 0;
  }
  .cat-tab {
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 30px;
    padding: 5px 8px;
    background: color-mix(in srgb, var(--c-bg) 88%, var(--c-mid));
    border: 1px solid color-mix(in srgb, var(--c-accent) 28%, transparent);
    border-radius: var(--radius);
    color: color-mix(in srgb, var(--c-accent) 88%, #fff 12%);
    font-size: 10.5px;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    cursor: pointer;
    transition: all 0.12s;
    text-align: center;
  }
  .cat-tab.active {
    background: color-mix(in srgb, var(--c-primary) 14%, transparent);
    border-color: color-mix(in srgb, var(--c-primary) 50%, transparent);
    color: var(--c-primary);
  }
  .cat-tab:hover:not(.active) {
    border-color: color-mix(in srgb, var(--c-accent) 42%, transparent);
    color: color-mix(in srgb, var(--c-accent) 100%, #fff 20%);
  }
  .cat-tab-fav {
    gap: 4px;
    padding: 5px 9px;
  }
  .cat-tab-fav .star {
    font-size: 13px;
    line-height: 1;
    color: color-mix(in srgb, var(--c-primary) 80%, var(--c-accent));
  }
  .cat-tab-fav.active .star {
    color: var(--c-primary);
  }
  .fav-count {
    padding: 0 5px;
    font-size: 9px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--c-primary);
    border-color: color-mix(in srgb, var(--c-primary) 40%, transparent);
    background: color-mix(in srgb, var(--c-primary) 22%, transparent);
  }

  /* Output */
  .output-section {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 6px 8px;
    flex-shrink: 0;
  }
  .output-actions {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  /* Single fixed-height line so the panel never reflows as the query grows;
     long patterns scroll horizontally (we cap at 250 chars anyway). */
  .output-text {
    display: block;
    font-family: 'Fira Mono', ui-monospace, monospace;
    font-size: 11px;
    color: var(--c-primary);
    white-space: nowrap;
    overflow-x: auto;
    overflow-y: hidden;
    line-height: 1.5;
    height: 28px;
    padding: 2px 2px 0;
  }
  .output-text.empty {
    color: color-mix(in srgb, var(--c-accent) 60%, transparent);
    font-style: italic;
  }
  .act-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    width: 24px;
    height: 24px;
    background: transparent;
    border: 1px solid color-mix(in srgb, var(--c-accent) 28%, transparent);
    border-radius: var(--radius);
    color: color-mix(in srgb, var(--c-accent) 70%, transparent);
    cursor: pointer;
    transition: all 0.12s;
  }
  .act-btn:hover:not(:disabled) {
    color: var(--c-primary);
    border-color: color-mix(in srgb, var(--c-primary) 40%, transparent);
  }
  .act-btn:disabled {
    opacity: 0.3;
    cursor: default;
  }
  .act-btn.copied {
    border-color: color-mix(in srgb, var(--c-success) 40%, transparent);
  }
  .copied-check {
    color: var(--c-success);
    font-size: 13px;
    font-weight: 700;
  }
  .act-clear:hover:not(:disabled) {
    border-color: color-mix(in srgb, var(--c-red) 40%, transparent);
  }
  .act-save {
    font-size: 14px;
    line-height: 1;
    color: color-mix(in srgb, var(--c-primary) 75%, var(--c-accent));
  }
  .act-save:hover:not(:disabled) {
    color: var(--c-primary);
    border-color: color-mix(in srgb, var(--c-primary) 50%, transparent);
  }
  .act-btn svg {
    display: block;
    opacity: 0.7;
    transition: opacity 0.12s;
  }
  .act-btn:hover:not(:disabled) svg {
    opacity: 1;
  }

  .char-bar {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 1;
    margin-left: 4px;
  }

  /* Reset sits apart from copy/save (past the char bar) and is labelled +
     danger-tinted so it reads unmistakably as "clear everything". */
  .reset-btn {
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 24px;
    padding: 0 9px;
    background: transparent;
    border: 1px solid color-mix(in srgb, var(--c-red) 32%, transparent);
    border-radius: var(--radius);
    color: color-mix(in srgb, var(--c-red) 82%, var(--c-accent));
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    cursor: pointer;
    transition: all 0.12s;
  }
  .reset-btn:hover {
    background: color-mix(in srgb, var(--c-red) 14%, transparent);
    border-color: color-mix(in srgb, var(--c-red) 55%, transparent);
    color: var(--c-red-bright);
  }
  .reset-icon {
    font-size: 13px;
    line-height: 1;
  }
  .char-track {
    flex: 1;
    height: 3px;
    background: color-mix(in srgb, var(--c-mid) 40%, transparent);
    border-radius: var(--radius);
    overflow: hidden;
  }
  .char-fill {
    height: 100%;
    background: color-mix(in srgb, var(--c-accent) 60%, transparent);
    border-radius: var(--radius);
    transition:
      width 0.15s,
      background 0.15s;
  }
  .char-fill.warn {
    background: #d97706;
  }
  .char-fill.over {
    background: var(--c-red);
  }
  .char-label {
    font-size: 9.5px;
    font-variant-numeric: tabular-nums;
    color: color-mix(in srgb, var(--c-accent) 75%, transparent);
    white-space: nowrap;
  }
  .char-label.warn {
    color: #d97706;
  }
  .char-label.over {
    color: var(--c-red-bright);
    font-weight: 600;
  }

  /* Shared headings */
  .row-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .section-label {
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: color-mix(in srgb, var(--c-accent) 85%, #fff 10%);
  }
  .empty-hint {
    font-size: 11px;
    font-style: italic;
    color: color-mix(in srgb, var(--c-accent) 70%, transparent);
  }

  /* Saved regex library (favorites view) */
  .fav-panel {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .fav-item {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 7px 8px;
  }
  .fav-item-head {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .fav-item-name {
    flex: 1;
    min-width: 0;
    font-size: 12px;
    font-weight: 600;
    color: var(--c-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .fav-item-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }
  .fav-item-actions .act-btn {
    width: 22px;
    height: 22px;
  }
  .fav-item-actions .act-clear {
    color: color-mix(in srgb, var(--c-muted) 80%, transparent);
    font-size: 11px;
  }
  .fav-item-actions .act-clear:hover {
    color: var(--c-red-bright);
  }
  .fav-item-regex {
    font-family: 'Fira Mono', ui-monospace, monospace;
    font-size: 10.5px;
    line-height: 1.4;
    color: color-mix(in srgb, var(--c-accent) 92%, #fff 18%);
    word-break: break-all;
  }
  .fav-cat {
    flex-shrink: 0;
    font-size: 8.5px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    padding: 2px 6px;
    border-radius: var(--radius);
    background: color-mix(in srgb, var(--c-accent) 16%, transparent);
    color: color-mix(in srgb, var(--c-accent) 95%, #fff 20%);
  }
  .fav-save-inline {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .mini-input {
    flex: 1;
    min-width: 0;
    padding: 4px 7px;
    background: color-mix(in srgb, var(--c-bg) 90%, var(--c-mid));
    border: 1px solid color-mix(in srgb, var(--c-accent) 34%, transparent);
    border-radius: var(--radius);
    color: var(--c-primary);
    font-size: 11px;
    outline: none;
  }
  .mini-input::placeholder {
    color: color-mix(in srgb, var(--c-accent) 60%, transparent);
  }
  .mini-btn {
    padding: 3px 9px;
    background: transparent;
    border: 1px solid color-mix(in srgb, var(--c-accent) 34%, transparent);
    border-radius: var(--radius);
    color: color-mix(in srgb, var(--c-accent) 92%, #fff 10%);
    font-size: 10.5px;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.12s;
    white-space: nowrap;
  }
  .mini-btn:hover:not(:disabled) {
    color: var(--c-primary);
    border-color: color-mix(in srgb, var(--c-primary) 40%, transparent);
  }
  .mini-btn:disabled {
    opacity: 0.3;
    cursor: default;
  }

  /* Options panel */
  .options-panel {
    flex: 1 1 auto;
    min-height: 120px;
    overflow-y: auto;
    padding: 8px;
  }
  .opt-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
    gap: 12px;
    align-items: start;
    /* Breathing room below the "Filter mods…" box so the first section labels
       (Item Rarity, Properties) don't touch it. */
    margin-top: 12px;
  }
  .opt-group {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .opt-group-wide {
    grid-column: span 2;
  }
  /* Item category: base picker + per-mod value inputs (same list styling as
     PoE1Regex's pick-list, which the grouped builder has no other use for). */
  .seg-row {
    display: flex;
    flex-wrap: wrap;
    gap: 3px;
    margin-bottom: 6px;
  }
  .seg-btn {
    padding: 3px 8px;
    background: transparent;
    border: 1px solid color-mix(in srgb, var(--c-accent) 32%, transparent);
    border-radius: var(--radius);
    color: color-mix(in srgb, var(--c-accent) 88%, #fff 12%);
    font-size: 10.5px;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.12s;
  }
  .seg-btn.active {
    background: color-mix(in srgb, var(--c-primary) 16%, transparent);
    border-color: color-mix(in srgb, var(--c-primary) 50%, transparent);
    color: var(--c-primary);
  }
  .seg-btn:hover:not(.active) {
    border-color: color-mix(in srgb, var(--c-accent) 50%, transparent);
  }
  .item-list {
    display: flex;
    flex-direction: column;
    flex-shrink: 0;
    gap: 1px;
    max-height: 180px;
    overflow-y: auto;
    border: 1px solid color-mix(in srgb, var(--c-accent) 18%, transparent);
    border-radius: var(--radius);
    padding: 2px;
  }
  .item-list-tall {
    max-height: 320px;
  }
  .item-row {
    display: block;
    width: 100%;
    text-align: left;
    padding: 4px 6px;
    background: transparent;
    border: none;
    border-radius: var(--radius);
    color: color-mix(in srgb, var(--c-accent) 92%, #fff 12%);
    font-size: 11px;
    cursor: pointer;
    transition: all 0.1s;
  }
  .item-row:hover {
    background: color-mix(in srgb, var(--c-accent) 10%, transparent);
  }
  .item-row.on {
    background: color-mix(in srgb, var(--c-success) 16%, transparent);
    color: var(--c-on);
    font-weight: 600;
  }
  .item-sub {
    font-weight: 400;
    font-size: 10px;
    color: color-mix(in srgb, var(--c-accent) 70%, transparent);
  }
  .item-mod {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 1px 4px;
  }
  .item-vals {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    padding-left: 20px;
  }
  .item-val {
    width: 64px;
    padding: 2px 5px;
    background: color-mix(in srgb, var(--c-bg) 90%, var(--c-mid));
    border: 1px solid color-mix(in srgb, var(--c-accent) 34%, transparent);
    border-radius: var(--radius);
    color: var(--c-primary);
    font-size: 10.5px;
    outline: none;
  }
  .item-tiers {
    display: flex;
    flex-direction: column;
    gap: 1px;
    padding-left: 20px;
    font-size: 10px;
    color: color-mix(in srgb, var(--c-accent) 75%, transparent);
  }
  .group-label {
    margin: 10px 0 3px;
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.07em;
    text-transform: uppercase;
    color: color-mix(in srgb, var(--c-primary) 70%, var(--c-accent));
  }
  .group-label:first-child {
    margin-top: 0;
  }
  .opt {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 2.5px 0;
    font-size: 11.5px;
    color: color-mix(in srgb, var(--c-accent) 96%, #fff 22%);
    cursor: pointer;
  }
  .opt:hover {
    color: var(--c-primary);
  }
  /* Selected options turn green for quick at-a-glance scanning. */
  .opt.on {
    color: var(--c-on);
    font-weight: 600;
  }
  .opt input[type='checkbox'] {
    accent-color: var(--c-primary);
    cursor: pointer;
  }
  .opt.on input[type='checkbox'] {
    accent-color: var(--c-on);
  }
  .minmax {
    display: flex;
    gap: 6px;
  }
  .minmax label,
  .kv {
    display: flex;
    align-items: center;
    gap: 4px;
    font-size: 11px;
    color: color-mix(in srgb, var(--c-accent) 90%, #fff 12%);
  }
  .kv {
    justify-content: space-between;
    padding: 1.5px 0;
  }
  .minmax input,
  .kv input {
    width: 56px;
    padding: 3px 5px;
    background: color-mix(in srgb, var(--c-bg) 90%, var(--c-mid));
    border: 1px solid color-mix(in srgb, var(--c-accent) 34%, transparent);
    border-radius: var(--radius);
    color: var(--c-primary);
    font-size: 11px;
    outline: none;
  }
  /* Group bar */
  .group-bar {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    flex-shrink: 0;
  }
  .group-chips {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
  }
  .group-chip {
    display: inline-flex;
    align-items: stretch;
    border: 1px solid color-mix(in srgb, var(--g, var(--c-accent)) 40%, transparent);
    border-radius: var(--radius);
    overflow: hidden;
  }
  .group-chip.active {
    border-color: var(--g, var(--c-on));
    background: color-mix(in srgb, var(--g, var(--c-on)) 16%, transparent);
  }
  .group-chip-sel {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    background: transparent;
    border: none;
    color: var(--g, color-mix(in srgb, var(--c-accent) 90%, #fff 12%));
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
  }
  .group-chip.active .group-chip-sel {
    color: var(--g, var(--c-on));
  }
  .group-chip-count {
    padding: 0 4px;
    font-size: 9px;
    font-variant-numeric: tabular-nums;
    background: color-mix(in srgb, var(--g, var(--c-accent)) 28%, transparent);
    border-color: color-mix(in srgb, var(--g, var(--c-accent)) 45%, transparent);
    color: #fff;
  }
  .group-chip-x {
    padding: 0 5px;
    background: transparent;
    border: none;
    border-left: 1px solid color-mix(in srgb, var(--c-accent) 22%, transparent);
    color: color-mix(in srgb, var(--c-muted) 70%, transparent);
    font-size: 9px;
    cursor: pointer;
  }
  .group-chip-x:hover {
    color: var(--c-red-bright);
  }
  .group-add {
    padding: 2px 8px;
    background: transparent;
    border: 1px dashed color-mix(in srgb, var(--c-accent) 35%, transparent);
    border-radius: var(--radius);
    color: color-mix(in srgb, var(--c-accent) 85%, transparent);
    font-size: 12px;
    line-height: 1;
    cursor: pointer;
  }
  .group-add:hover {
    color: var(--c-primary);
    border-color: color-mix(in srgb, var(--c-primary) 45%, transparent);
  }
  /* "AND" between groups — small, muted, never wraps onto its own line. */
  .group-and {
    align-self: center;
    flex-shrink: 0;
    padding: 0 1px;
    font-size: 8.5px;
    font-weight: 700;
    letter-spacing: 0.1em;
    color: color-mix(in srgb, var(--c-accent) 55%, transparent);
  }

  /* "?" help affordance with a hover/focus tooltip explaining OR vs AND. */
  .group-help {
    position: relative;
    margin-left: auto;
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 15px;
    height: 15px;
    padding: 0;
    background: transparent;
    border-radius: 50%;
    border: 1px solid color-mix(in srgb, var(--c-accent) 40%, transparent);
    color: color-mix(in srgb, var(--c-accent) 88%, #fff 10%);
    font-size: 10px;
    font-weight: 700;
    line-height: 1;
    cursor: help;
    outline: none;
  }
  .group-help:hover,
  .group-help:focus-visible {
    border-color: color-mix(in srgb, var(--c-primary) 50%, transparent);
    color: var(--c-primary);
  }
  .group-help-tip {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    width: 210px;
    padding: 6px 8px;
    color: var(--c-primary);
    font-size: 10px;
    font-weight: 400;
    line-height: 1.45;
    letter-spacing: normal;
    text-transform: none;
    box-shadow: var(--shadow-pop);
    z-index: 50;
    opacity: 0;
    visibility: hidden;
    pointer-events: none;
    transition: opacity 0.12s;
  }
  .group-help:hover .group-help-tip,
  .group-help:focus-visible .group-help-tip {
    opacity: 1;
    visibility: visible;
  }
  .active-conditions {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    max-height: 50px;
    overflow-y: auto;
    flex-shrink: 0;
  }
  .cond-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    max-width: 160px;
    padding: 2px 4px 2px 7px;
    background: color-mix(in srgb, var(--g, var(--c-on)) 14%, transparent);
    border: 1px solid color-mix(in srgb, var(--g, var(--c-on)) 45%, transparent);
    border-radius: 10px;
    font-size: 10px;
    color: var(--g, var(--c-on));
  }
  .cond-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .cond-chip button {
    background: transparent;
    border: none;
    color: color-mix(in srgb, var(--c-on) 75%, transparent);
    font-size: 9px;
    cursor: pointer;
    padding: 0 1px;
  }
  .cond-chip button:hover {
    color: var(--c-red-bright);
  }
  .grp-badge {
    flex-shrink: 0;
    min-width: 14px;
    text-align: center;
    padding: 1px 4px;
    font-size: 8.5px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    background: color-mix(in srgb, var(--g, var(--c-on)) 26%, transparent);
    border-color: color-mix(in srgb, var(--g, var(--c-on)) 45%, transparent);
    color: var(--g, var(--c-on));
  }

  /* Affix list */
  .affix-list {
    display: flex;
    flex-direction: column;
    gap: 1px;
    max-height: 220px;
    overflow-y: auto;
    border: 1px solid color-mix(in srgb, var(--c-accent) 12%, transparent);
    border-radius: var(--radius);
    padding: 2px;
  }
  .affix-row {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 1px 2px;
    border-radius: var(--radius);
  }
  .affix-row.active {
    background: color-mix(in srgb, var(--g, var(--c-on)) 14%, transparent);
    box-shadow: inset 2px 0 0 var(--g, var(--c-on));
  }
  .affix-row.excluded {
    background: color-mix(in srgb, var(--c-red) 12%, transparent);
  }
  .affix-row.excluded .affix-name {
    color: var(--c-red-bright);
    font-weight: 600;
  }
  .affix-name {
    flex: 1;
    text-align: left;
    background: transparent;
    border: none;
    color: color-mix(in srgb, var(--c-accent) 94%, #fff 20%);
    font-size: 11px;
    line-height: 1.35;
    cursor: pointer;
    padding: 3px 2px;
  }
  .affix-row.active .affix-name {
    color: var(--c-on);
    font-weight: 600;
  }
  .affix-name:hover {
    color: var(--c-primary);
  }
  .affix-val {
    width: 46px;
    flex-shrink: 0;
    padding: 2px 4px;
    background: color-mix(in srgb, var(--c-bg) 90%, var(--c-mid));
    border: 1px solid color-mix(in srgb, var(--c-accent) 40%, transparent);
    border-radius: var(--radius);
    color: var(--c-primary);
    font-size: 11px;
    outline: none;
  }

  /* Bottom (custom text + import) */
  .bottom-section {
    display: flex;
    flex-direction: column;
    gap: 4px;
    flex-shrink: 0;
  }
  .custom-input {
    width: 100%;
    padding: 5px 8px;
    background: color-mix(in srgb, var(--c-bg) 94%, var(--c-mid));
    border: 1px solid color-mix(in srgb, var(--c-accent) 30%, transparent);
    border-radius: var(--radius);
    color: var(--c-primary);
    font-family: 'Fira Mono', ui-monospace, monospace;
    font-size: 11px;
    outline: none;
    box-sizing: border-box;
    transition: border-color 0.15s;
  }
  .custom-input:focus {
    border-color: color-mix(in srgb, var(--c-accent) 55%, transparent);
  }
  .custom-input::placeholder {
    color: color-mix(in srgb, var(--c-accent) 60%, transparent);
  }
  .import-bar {
    display: flex;
    gap: 4px;
  }
  .import-bar .custom-input {
    flex: 1;
  }
  .import-hint {
    font-size: 10px;
    line-height: 1.35;
    color: color-mix(in srgb, var(--c-accent) 72%, transparent);
  }
</style>
