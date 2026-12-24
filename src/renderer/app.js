const state = {
  settings: null,
  batchItems: [],
  batchSelected: new Set(),
  channelItems: [],
  channelFilteredItems: [],
  channelSelected: new Set(),
  channelFilter: '',
  channelPostFilter: {
    keyword: '',
    dateFrom: '',
    dateTo: '',
    minViews: 0,
    durationRange: 'all',
    sortBy: 'default',
  },
  channelViewMode: 'grid', // 'grid' | 'list'
  channelDisplayLimit: 120,
  idScanItems: [],
  idScanSelected: new Set(),
  idScanViewMode: 'grid', // 'grid' | 'list'
  searchItems: [],
  searchFilteredItems: [],
  searchSelected: new Set(),
  searchPostFilter: {
    keyword: '',
    dateFrom: '',
    dateTo: '',
    minViews: 0,
    durationRange: 'all',
    sortBy: 'default',
  },
  searchViewMode: 'grid', // 'grid' | 'list'
  searchTags: [],
  searchActiveTag: '',
  watchlist: null,
  gridCols: localStorage.getItem('tikdown_grid_cols') || '4',
  queue: [],
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDuration(sec) {
  const s = Math.round(Number(sec) || 0);
  if (s <= 0) return '';
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

function formatNumber(n) {
  const num = Number(n) || 0;
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
  return num > 0 ? String(num) : '';
}

function formatUploadDate(ts, id) {
  let unixSec = Number(ts) || 0;
  if (!unixSec && /^\d{10,25}$/.test(String(id || ''))) {
    try {
      const derived = Number(BigInt(id) >> 32n);
      if (derived > 1400000000 && derived < 2500000000) {
        unixSec = derived;
      }
    } catch (_) {}
  }
  if (!unixSec) return '';
  const d = new Date(unixSec * 1000);
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3500);
}

function switchTab(tabId) {
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabId);
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${tabId}`);
  });
}

function parseLinksFromTextarea() {
  const raw = document.getElementById('batch-textarea').value;
  const lines = raw
    .split(/[\r\n]+/)
    .map((l) => l.trim())
    .filter(Boolean);

  const unique = [];
  const seen = new Set();
  for (const line of lines) {
    const match = line.match(/https?:\/\/[^\s]+/i);
    const url = match ? match[0] : line;
    if (/^https?:\/\//i.test(url) && !seen.has(url)) {
      seen.add(url);
      unique.push(url);
    }
  }
  return unique;
}

function updateBatchHint() {
  const urls = parseLinksFromTextarea();
  document.getElementById('batch-count-hint').textContent = `${urls.length} link hợp lệ`;
}

const resolvedThumbCache = new Map(); // key -> dataUrl | '__NONE__'

function getThumbCacheKey(item, candidates) {
  return item.url || item.id || candidates[0] || '';
}

function buildThumbImgHtml(item) {
  const candidates =
    Array.isArray(item.thumbCandidates) && item.thumbCandidates.length
      ? item.thumbCandidates
      : [item.thumbnail, item.fallbackThumbnail].filter(Boolean);
  if (!candidates.length) {
    return '<div class="thumb-placeholder">🎬</div>';
  }
  const thumbKey = getThumbCacheKey(item, candidates);
  const cached = thumbKey ? resolvedThumbCache.get(thumbKey) : null;
  if (cached === '__NONE__') {
    return '<div class="thumb-placeholder">🎬</div>';
  }
  const initialSrc = cached || candidates[0];
  return `<img class="thumb-img" src="${escapeHtml(initialSrc)}" data-thumb-key="${escapeHtml(
    thumbKey
  )}" data-candidates="${escapeHtml(JSON.stringify(candidates))}" referrerpolicy="no-referrer" loading="lazy" alt="thumb" />`;
}

function attachThumbFallbacks(container) {
  container.querySelectorAll('img.thumb-img').forEach((img) => {
    img.addEventListener('error', async () => {
      const thumbKey = img.dataset.thumbKey || '';
      if (img.dataset.retried === '1') {
        if (thumbKey) resolvedThumbCache.set(thumbKey, '__NONE__');
        const parent = img.parentElement;
        img.remove();
        if (parent && !parent.querySelector('.thumb-placeholder')) {
          const ph = document.createElement('div');
          ph.className = 'thumb-placeholder';
          ph.textContent = '🎬';
          parent.prepend(ph);
        }
        return;
      }

      img.dataset.retried = '1';
      let candidates = [];
      try {
        candidates = JSON.parse(img.dataset.candidates || '[]');
      } catch (_) {}
      if (!candidates.length && img.src) {
        candidates = [img.src];
      }

      try {
        const dataUrl = await window.api.fetchThumbnail(candidates);
        if (dataUrl) {
          if (thumbKey) resolvedThumbCache.set(thumbKey, dataUrl);
          if (img.isConnected) {
            img.src = dataUrl;
          }
          return;
        }
      } catch (_) {}

      if (thumbKey) resolvedThumbCache.set(thumbKey, '__NONE__');
      if (img.isConnected) {
        const parent = img.parentElement;
        img.remove();
        if (parent && !parent.querySelector('.thumb-placeholder')) {
          const ph = document.createElement('div');
          ph.className = 'thumb-placeholder';
          ph.textContent = '🎬';
          parent.prepend(ph);
        }
      }
    });
  });
}

function renderVideoCardGrid(
  containerId,
  items,
  selectedSet,
  onToggle,
  viewMode = 'grid',
  onQuickDownload = null,
  onPreview = null
) {
  const container = document.getElementById(containerId);
  if (!items.length) {
    container.className = 'video-list-view';
    container.innerHTML = '<div class="empty-state">Không có video phù hợp.</div>';
    return;
  }

  if (viewMode === 'list') {
    container.className = 'video-list-view';
    container.style.gridTemplateColumns = '';
    container.innerHTML = items
      .map((item, idx) => {
        const key = item.url || String(idx);
        const isSelected = selectedSet.has(key);
        const dur = formatDuration(item.duration);
        const views = formatNumber(item.playCount);
        const likes = formatNumber(item.diggCount);
        const dateStr = formatUploadDate(item.uploadTimestamp, item.id);
        return `
          <div class="video-row ${isSelected ? 'selected' : ''}" data-key="${escapeHtml(key)}">
            <input type="checkbox" class="video-row-check" ${isSelected ? 'checked' : ''} />
            <div class="video-row-thumb">
              ${buildThumbImgHtml(item)}
            </div>
            <div class="video-row-body">
              <div class="video-row-title" title="${escapeHtml(item.title)}">#${idx + 1} • ${escapeHtml(
          item.title || 'TikTok Video'
        )}</div>
              <div class="video-row-stats">
                <span>@${escapeHtml(item.author || 'tiktok')}</span>
                ${dateStr ? `<span>📅 ${escapeHtml(dateStr)}</span>` : ''}
                ${dur ? `<span>⏱ ${dur}</span>` : ''}
                ${views ? `<span>👁 ${views}</span>` : ''}
                ${likes ? `<span>♥ ${likes}</span>` : ''}
              </div>
            </div>
            <div class="video-row-actions">
              ${
                onPreview
                  ? `<button class="btn btn-ghost btn-sm btn-quick-preview" data-idx="${idx}" type="button">▶ Xem</button>`
                  : ''
              }
              ${
                onQuickDownload
                  ? `<button class="btn btn-secondary btn-sm btn-quick-dl" data-key="${escapeHtml(key)}" type="button">⬇ Tải</button>`
                  : ''
              }
            </div>
          </div>
        `;
      })
      .join('');

    attachThumbFallbacks(container);

    container.querySelectorAll('.video-row').forEach((row) => {
      row.addEventListener('click', (e) => {
        if (e.target.closest('.btn-quick-dl') || e.target.closest('.btn-quick-preview')) return;
        const key = row.dataset.key;
        const checkbox = row.querySelector('.video-row-check');
        if (e.target !== checkbox) {
          checkbox.checked = !checkbox.checked;
        }
        onToggle(key, checkbox.checked);
        row.classList.toggle('selected', checkbox.checked);
      });
    });

    if (onPreview) {
      container.querySelectorAll('.btn-quick-preview').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const idx = Number(btn.dataset.idx);
          if (!Number.isNaN(idx) && items[idx]) onPreview(items, idx);
        });
      });
    }

    if (onQuickDownload) {
      container.querySelectorAll('.btn-quick-dl').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const item = items.find((i) => i.url === btn.dataset.key);
          if (item) onQuickDownload(item);
        });
      });
    }
    return;
  }

  container.className = 'video-grid';
  container.dataset.dense = state.gridCols !== 'auto' && Number(state.gridCols) >= 7 ? '1' : '0';
  container.style.gridTemplateColumns =
    state.gridCols && state.gridCols !== 'auto'
      ? `repeat(${state.gridCols}, minmax(0, 1fr))`
      : '';
  container.innerHTML = items
    .map((item, idx) => {
      const key = item.url || String(idx);
      const isSelected = selectedSet.has(key);
      const dur = formatDuration(item.duration);
      const views = formatNumber(item.playCount);
      const dateStr = formatUploadDate(item.uploadTimestamp, item.id);
      return `
        <div class="video-card ${isSelected ? 'selected' : ''}" data-key="${escapeHtml(key)}">
          <div class="thumb-wrap">
            ${buildThumbImgHtml(item)}
            <input type="checkbox" class="video-check" ${isSelected ? 'checked' : ''} />
            <span class="index-badge">#${idx + 1}</span>
            ${
              onPreview
                ? `<button class="btn-card-play" data-idx="${idx}" type="button" title="Xem clip online">▶</button>`
                : ''
            }
            ${dur ? `<span class="duration-badge">${dur}</span>` : ''}
          </div>
          <div class="video-info">
            <div class="video-title" title="${escapeHtml(item.title)}">${escapeHtml(item.title || 'TikTok Video')}</div>
            ${dateStr ? `<div class="video-date">📅 ${escapeHtml(dateStr)}</div>` : ''}
            <div class="video-meta">
              <span>@${escapeHtml(item.author || 'tiktok')}</span>
              <span>${views ? `👁 ${views}` : ''}</span>
            </div>
          </div>
        </div>
      `;
    })
    .join('');

  attachThumbFallbacks(container);

  if (onPreview) {
    container.querySelectorAll('.btn-card-play').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const idx = Number(btn.dataset.idx);
        if (!Number.isNaN(idx) && items[idx]) onPreview(items, idx);
      });
    });
  }

  container.querySelectorAll('.video-card').forEach((card) => {
    card.addEventListener('click', (e) => {
      if (e.target.closest('.btn-card-play')) return;
      const key = card.dataset.key;
      const checkbox = card.querySelector('.video-check');
      if (e.target !== checkbox) {
        checkbox.checked = !checkbox.checked;
      }
      onToggle(key, checkbox.checked);
      card.classList.toggle('selected', checkbox.checked);
    });
  });
}

function renderBatchPreview() {
  const wrap = document.getElementById('batch-preview-wrap');
  wrap.classList.remove('hidden');
  document.getElementById('batch-preview-count').textContent = state.batchItems.length;
  renderVideoCardGrid(
    'batch-preview-list',
    state.batchItems,
    state.batchSelected,
    (key, checked) => {
      if (checked) state.batchSelected.add(key);
      else state.batchSelected.delete(key);
    },
    'grid',
    null,
    (list, idx) =>
      openVideoPreview(list, idx, {
        selectedSet: state.batchSelected,
        formatSelectId: 'batch-format',
        onSelectionChanged: () => renderBatchPreview(),
      })
  );
}

function resolveItemTimestamp(item) {
  let unixSec = Number(item?.uploadTimestamp || item?.createTime) || 0;
  if (!unixSec && /^\d{10,25}$/.test(String(item?.id || ''))) {
    try {
      const derived = Number(BigInt(item.id) >> 32n);
      if (derived > 1400000000 && derived < 2500000000) unixSec = derived;
    } catch (_) {}
  }
  return unixSec;
}

function readPreFilterFromInputs(prefix) {
  const dateFrom = document.getElementById(`${prefix}-date-from`).value;
  const dateTo = document.getElementById(`${prefix}-date-to`).value;
  if (dateFrom && dateTo && dateFrom > dateTo) {
    throw new Error('Ngày bắt đầu không thể lớn hơn ngày kết thúc');
  }
  const startTs = dateFrom ? Math.floor(new Date(`${dateFrom}T00:00:00`).getTime() / 1000) : 0;
  const endTs = dateTo ? Math.floor(new Date(`${dateTo}T23:59:59.999`).getTime() / 1000) : 0;
  const minViews = Number(document.getElementById(`${prefix}-min-views`)?.value) || 0;
  const durationRange = document.getElementById(`${prefix}-duration`)?.value || 'all';
  const includeKeyword = (document.getElementById(`${prefix}-keyword`)?.value || '').trim();
  if (!startTs && !endTs && !minViews && durationRange === 'all' && !includeKeyword) {
    return null;
  }
  return { startTs, endTs, minViews, durationRange, includeKeyword };
}

function resetPreFilterInputs(prefix) {
  document.getElementById(`${prefix}-date-from`).value = '';
  document.getElementById(`${prefix}-date-to`).value = '';
  const mv = document.getElementById(`${prefix}-min-views`);
  if (mv) mv.value = '0';
  const dr = document.getElementById(`${prefix}-duration`);
  if (dr) dr.value = 'all';
  const kw = document.getElementById(`${prefix}-keyword`);
  if (kw) kw.value = '';
}

function applyPostScanFilterAndSort(items, f) {
  const kwRaw = String(f?.keyword || '').trim().toLowerCase();
  const startTs = f?.dateFrom ? Math.floor(new Date(`${f.dateFrom}T00:00:00`).getTime() / 1000) : 0;
  const endTs = f?.dateTo ? Math.floor(new Date(`${f.dateTo}T23:59:59.999`).getTime() / 1000) : 0;
  const minViews = Number(f?.minViews) || 0;
  const durRange = f?.durationRange || 'all';
  const sortBy = f?.sortBy || 'default';

  const filtered = (items || []).filter((v) => {
    if (kwRaw) {
      const hay = `${v.title || ''} ${v.author || ''} ${v.id || ''}`.toLowerCase();
      const tokens = kwRaw.includes(',')
        ? kwRaw.split(',').map((s) => s.trim()).filter(Boolean)
        : [kwRaw];
      if (tokens.length && !tokens.some((tk) => hay.includes(tk))) return false;
    }

    if (startTs > 0 || endTs > 0) {
      const ts = resolveItemTimestamp(v);
      if (!ts || ts <= 0) return false;
      if (startTs > 0 && ts < startTs) return false;
      if (endTs > 0 && ts > endTs) return false;
    }

    if (minViews > 0 && (Number(v.playCount) || 0) < minViews) {
      return false;
    }

    if (durRange !== 'all') {
      const dur = Number(v.duration) || 0;
      if (durRange === 'short' && !(dur > 0 && dur < 30)) return false;
      if (durRange === 'medium' && !(dur >= 30 && dur <= 60)) return false;
      if (durRange === 'long' && !(dur > 60)) return false;
      if (durRange === 'very_long' && !(dur > 180)) return false;
    }

    return true;
  });

  if (sortBy === 'default') return filtered;

  const sorted = [...filtered];
  if (sortBy === 'newest') {
    sorted.sort((a, b) => resolveItemTimestamp(b) - resolveItemTimestamp(a));
  } else if (sortBy === 'oldest') {
    sorted.sort((a, b) => resolveItemTimestamp(a) - resolveItemTimestamp(b));
  } else if (sortBy === 'views_desc') {
    sorted.sort((a, b) => (Number(b.playCount) || 0) - (Number(a.playCount) || 0));
  } else if (sortBy === 'likes_desc') {
    sorted.sort((a, b) => (Number(b.diggCount) || 0) - (Number(a.diggCount) || 0));
  } else if (sortBy === 'duration_desc') {
    sorted.sort((a, b) => (Number(b.duration) || 0) - (Number(a.duration) || 0));
  }
  return sorted;
}

function renderChannelResults() {
  const wrap = document.getElementById('channel-results-wrap');
  wrap.classList.remove('hidden');
  const filtered = applyPostScanFilterAndSort(state.channelItems, state.channelPostFilter);
  state.channelFilteredItems = filtered;

  const selectedVisibleCount = filtered.filter((i) => state.channelSelected.has(i.url)).length;
  document.getElementById('channel-result-count').textContent = String(filtered.length);
  document.getElementById('channel-filter-count').textContent = `Hiển thị ${filtered.length} / ${state.channelItems.length}`;
  document.getElementById('btn-channel-download-selected').textContent =
    `⬇ Tải (${selectedVisibleCount}) Video`;

  const visibleItems = filtered.slice(0, state.channelDisplayLimit);
  const loadMoreBar = document.getElementById('channel-load-more-bar');
  if (filtered.length > visibleItems.length) {
    loadMoreBar.classList.remove('hidden');
    document.getElementById('channel-showing-hint').textContent =
      `Đang hiển thị ${visibleItems.length} / ${filtered.length} video (các nút Chọn tất cả & Tải vẫn áp dụng cho toàn bộ ${filtered.length} video đang lọc)`;
  } else {
    loadMoreBar.classList.add('hidden');
  }

  if (!filtered.length) {
    document.getElementById('channel-video-grid').innerHTML =
      '<div class="empty-state">Không có video nào khớp bộ lọc sau khi quét.</div>';
    return;
  }

  renderVideoCardGrid(
    'channel-video-grid',
    visibleItems,
    state.channelSelected,
    (key, checked) => {
      if (checked) state.channelSelected.add(key);
      else state.channelSelected.delete(key);
      const nextCount = state.channelFilteredItems.filter((i) => state.channelSelected.has(i.url)).length;
      document.getElementById('btn-channel-download-selected').textContent =
        `⬇ Tải (${nextCount}) Video`;
    },
    state.channelViewMode,
    async (item) => {
      const downloadDir = await promptDownloadDestination('1 video');
      if (!downloadDir) return;
      const format = document.getElementById('channel-format').value;
      await window.api.enqueue({ videos: [item], format, downloadDir });
      showToast(`Đã thêm "${item.title.slice(0, 35)}..." vào hàng đợi`, 'success');
    },
    (list, idx) =>
      openVideoPreview(list, idx, {
        selectedSet: state.channelSelected,
        formatSelectId: 'channel-format',
        onSelectionChanged: () => renderChannelResults(),
      })
  );
}

function parseIdsCount() {
  const raw = document.getElementById('idscan-ids').value;
  const tokens = raw.split(/[\r\n,;\s]+/).map((t) => t.trim()).filter(Boolean);
  const seen = new Set();
  for (const token of tokens) {
    const vm = token.match(/\/video\/(\d{8,25})/);
    const id = vm ? vm[1] : token.match(/^(\d{8,25})$/)?.[1];
    if (id) seen.add(id);
  }
  return seen.size;
}

function updateIdScanHint() {
  document.getElementById('idscan-count-hint').textContent = `${parseIdsCount()} ID hợp lệ`;
}

function renderIdScanResults() {
  const wrap = document.getElementById('idscan-results-wrap');
  wrap.classList.remove('hidden');
  document.getElementById('idscan-result-count').textContent = state.idScanItems.length;
  document.getElementById('btn-idscan-download-selected').textContent =
    `⬇ Tải (${state.idScanSelected.size}) Video`;

  renderVideoCardGrid(
    'idscan-video-grid',
    state.idScanItems,
    state.idScanSelected,
    (key, checked) => {
      if (checked) state.idScanSelected.add(key);
      else state.idScanSelected.delete(key);
      document.getElementById('btn-idscan-download-selected').textContent =
        `⬇ Tải (${state.idScanSelected.size}) Video`;
    },
    state.idScanViewMode,
    async (item) => {
      const downloadDir = await promptDownloadDestination('1 video');
      if (!downloadDir) return;
      const format = document.getElementById('idscan-format').value;
      await window.api.enqueue({ videos: [item], format, downloadDir });
      showToast(`Đã thêm "${item.title.slice(0, 35)}..." vào hàng đợi`, 'success');
    },
    (list, idx) =>
      openVideoPreview(list, idx, {
        selectedSet: state.idScanSelected,
        formatSelectId: 'idscan-format',
        onSelectionChanged: () => renderIdScanResults(),
      })
  );
}

function renderSearchResults() {
  const wrap = document.getElementById('search-results-wrap');
  if (!state.searchItems.length) {
    state.searchFilteredItems = [];
    wrap.classList.add('hidden');
    return;
  }
  wrap.classList.remove('hidden');

  const filtered = applyPostScanFilterAndSort(state.searchItems, state.searchPostFilter);
  state.searchFilteredItems = filtered;

  const selectedVisibleCount = filtered.filter((i) => state.searchSelected.has(i.url)).length;
  document.getElementById('search-filter-count').textContent = `Hiển thị ${filtered.length} / ${state.searchItems.length}`;
  document.getElementById('btn-search-download-selected').textContent = `⬇ Tải (${selectedVisibleCount}) Video`;

  if (!filtered.length) {
    document.getElementById('search-video-grid').innerHTML =
      '<div class="empty-state">Không có video nào khớp bộ lọc sau khi quét.</div>';
    return;
  }

  renderVideoCardGrid(
    'search-video-grid',
    filtered,
    state.searchSelected,
    (key, checked) => {
      if (checked) state.searchSelected.add(key);
      else state.searchSelected.delete(key);
      const nextCount = state.searchFilteredItems.filter((i) => state.searchSelected.has(i.url)).length;
      document.getElementById('btn-search-download-selected').textContent = `⬇ Tải (${nextCount}) Video`;
    },
    state.searchViewMode,
    async (item) => {
      const downloadDir = await promptDownloadDestination('1 video');
      if (!downloadDir) return;
      const format = document.getElementById('search-format').value;
      await window.api.enqueue({ videos: [item], format, downloadDir });
      showToast(`Đã thêm "${item.title.slice(0, 35)}..." vào hàng đợi`, 'success');
    },
    (list, idx) =>
      openVideoPreview(list, idx, {
        selectedSet: state.searchSelected,
        formatSelectId: 'search-format',
        onSelectionChanged: () => renderSearchResults(),
      })
  );
}

function renderSearchTagsBar() {
  const bar = document.getElementById('search-tags-bar');
  if (!state.searchTags.length) {
    bar.classList.add('hidden');
    bar.innerHTML = '';
    return;
  }
  bar.classList.remove('hidden');
  bar.innerHTML =
    '<span class="muted">Hashtag liên quan:</span>' +
    state.searchTags
      .map((t) => {
        const isActive = t.cha_name && t.cha_name === state.searchActiveTag;
        const views = formatNumber(t.view_count);
        return `<button type="button" class="tag-chip ${isActive ? 'active' : ''}" data-tag="${escapeHtml(t.cha_name)}">#${escapeHtml(t.cha_name)}${views ? ` (${views})` : ''}</button>`;
      })
      .join('');

  bar.querySelectorAll('.tag-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const tag = chip.dataset.tag;
      if (!tag) return;
      document.getElementById('search-query').value = `#${tag}`;
      document.getElementById('search-mode').value = 'hashtag';
      document.getElementById('btn-search-videos').click();
    });
  });
}

function renderBuildInfo(info) {
  if (!info || !info.label) return;
  const sidebarEl = document.getElementById('sidebar-build-info');
  const settingEl = document.getElementById('setting-build-info');
  if (sidebarEl) {
    sidebarEl.textContent = `v${info.version || '1.0.0'} • ${info.buildDateDisplay || ''} (#${info.dailyBuild || 1})`;
    sidebarEl.title = info.label;
    sidebarEl.classList.remove('hidden');
  }
  if (settingEl) {
    settingEl.textContent = `${info.label} (Mã tệp: ${info.buildTag || ''})`;
  }
}

function renderWatchlist(wlState) {
  state.watchlist = wlState;
  if (!wlState) return;

  const { config = {}, channels = [], notifications = [], isChecking = false, statusMessage = '' } = wlState;

  document.getElementById('watchlist-enabled').checked = config.enabled !== false;
  document.getElementById('watchlist-interval').value = String(config.intervalMinutes || 15);
  document.getElementById('watchlist-auto-dl').checked = Boolean(config.autoDownloadMatched);

  const checkBtn = document.getElementById('btn-watchlist-check-now');
  checkBtn.disabled = isChecking;
  checkBtn.textContent = isChecking ? '⏳ Đang kiểm tra...' : '🔄 Kiểm Tra Ngay';

  const statusEl = document.getElementById('watchlist-status');
  if (statusMessage) {
    statusEl.className = 'scan-status';
    statusEl.textContent = statusMessage;
    statusEl.classList.remove('hidden');
  } else {
    statusEl.classList.add('hidden');
  }

  const unreadCount = notifications.filter((n) => !n.read).length;
  const badge = document.getElementById('watchlist-badge');
  badge.textContent = String(unreadCount);
  badge.classList.toggle('hidden', unreadCount === 0);

  document.getElementById('watchlist-channel-count').textContent = String(channels.length);
  document.getElementById('watchlist-notif-count').textContent = String(notifications.length);

  const channelsEl = document.getElementById('watchlist-channels-list');
  if (!channels.length) {
    channelsEl.innerHTML = '<div class="empty-state">Chưa theo dõi kênh nào. Nhập @username hoặc link kênh ở trên để bắt đầu.</div>';
  } else {
    channelsEl.innerHTML = channels
      .map((ch) => {
        const kws = Array.isArray(ch.keywords) ? ch.keywords : [];
        const kwHtml = kws.length
          ? kws.map((k) => `<span class="kw-pill">${escapeHtml(k)}</span>`).join('')
          : '<span class="kw-pill all">Mọi video mới</span>';
        const lastChecked = ch.lastCheckedAt
          ? formatUploadDate(Math.floor(ch.lastCheckedAt / 1000))
          : 'Chưa quét';
        return `
          <div class="watchlist-channel-card ${ch.active ? '' : 'paused'}" data-cid="${escapeHtml(ch.id)}">
            <div class="watchlist-channel-top">
              <div>
                <div class="watchlist-channel-name">@${escapeHtml(ch.username)}</div>
                <div class="watchlist-channel-meta">Quét gần nhất: ${escapeHtml(lastChecked)} • ${ch.active ? 'Đang bật' : 'Tạm dừng'}</div>
              </div>
              <div class="row-actions">
                <button type="button" class="btn btn-ghost btn-sm btn-wl-toggle">${ch.active ? '⏸ Tạm dừng' : '▶ Bật lại'}</button>
                <button type="button" class="btn btn-secondary btn-sm btn-wl-edit-kw">✏ Từ khóa</button>
                <button type="button" class="btn btn-danger-ghost btn-sm btn-wl-remove">✕</button>
              </div>
            </div>
            <div class="watchlist-kw-row">${kwHtml}</div>
          </div>
        `;
      })
      .join('');

    channelsEl.querySelectorAll('.watchlist-channel-card').forEach((card) => {
      const channelId = card.dataset.cid;
      const ch = channels.find((c) => c.id === channelId);
      if (!ch) return;

      card.querySelector('.btn-wl-toggle').addEventListener('click', async () => {
        const nextState = await window.api.updateWatchlistChannel({
          channelId,
          updates: { active: !ch.active },
        });
        renderWatchlist(nextState);
      });

      card.querySelector('.btn-wl-edit-kw').addEventListener('click', async () => {
        const currentText = (ch.keywords || []).join(', ');
        const next = window.prompt(
          `Nhập từ khóa / #hashtag cho @${ch.username} (cách nhau dấu phẩy, để trống = báo mọi video mới):`,
          currentText
        );
        if (next === null) return;
        const nextState = await window.api.updateWatchlistChannel({
          channelId,
          updates: { keywordsText: next },
        });
        renderWatchlist(nextState);
        showToast(`Đã cập nhật từ khóa cho @${ch.username}`, 'success');
      });

      card.querySelector('.btn-wl-remove').addEventListener('click', async () => {
        const nextState = await window.api.removeWatchlistChannel(channelId);
        renderWatchlist(nextState);
      });
    });
  }

  const notifsEl = document.getElementById('watchlist-notifications-list');
  if (!notifications.length) {
    notifsEl.innerHTML = '<div class="empty-state">Chưa có thông báo video mới nào.</div>';
  } else {
    const notifVideos = notifications.map((n) => {
      const v = n.video || {};
      const username = n.channelUsername || v.author || n.username || 'tiktok';
      const thumbUrl = v.thumbnail || (v.thumbCandidates && v.thumbCandidates[0]) || n.thumbnail || '';
      return {
        id: v.id || n.videoId || '',
        url: v.url || n.url || '',
        title: v.title || n.title || 'Video TikTok mới',
        author: v.author || username,
        thumbnail: thumbUrl,
        thumbCandidates: v.thumbCandidates || (thumbUrl ? [thumbUrl] : []),
        duration: v.duration || n.duration || 0,
        playCount: v.playCount || n.playCount || 0,
        diggCount: v.diggCount || n.diggCount || 0,
        createTime: v.createTime || n.createTime || 0,
        playUrl: v.playUrl || n.playUrl || '',
      };
    });

    notifsEl.innerHTML = notifications
      .map((n, idx) => {
        const item = notifVideos[idx];
        const matched = Array.isArray(n.matchedKeywords) ? n.matchedKeywords : [];
        const matchHtml = matched.length
          ? matched.map((k) => `<span class="kw-pill">${escapeHtml(k)}</span>`).join('')
          : '<span class="kw-pill all">Video mới</span>';
        const dateStr = formatUploadDate(item.createTime, item.id) || formatUploadDate(Math.floor((n.detectedAt || 0) / 1000));
        return `
          <div class="watchlist-notif-item ${n.read ? '' : 'unread'}" data-nidx="${idx}">
            <div class="watchlist-notif-thumb">${buildThumbImgHtml(item)}</div>
            <div class="watchlist-notif-body">
              <div class="watchlist-notif-title" title="${escapeHtml(item.title)}">${escapeHtml(item.title)}</div>
              <div class="watchlist-channel-meta">@${escapeHtml(item.author)} ${dateStr ? `• 📅 ${escapeHtml(dateStr)}` : ''}</div>
              <div class="watchlist-kw-row">${matchHtml}</div>
              <div class="watchlist-notif-actions">
                <button type="button" class="btn btn-secondary btn-sm btn-wl-preview">▶ Xem online</button>
                <button type="button" class="btn btn-primary btn-sm btn-wl-download">⬇ Tải video</button>
              </div>
            </div>
          </div>
        `;
      })
      .join('');

    attachThumbFallbacks(notifsEl);

    notifsEl.querySelectorAll('.watchlist-notif-item').forEach((row) => {
      const idx = Number(row.dataset.nidx);
      const item = notifVideos[idx];
      if (!item) return;

      row.querySelector('.btn-wl-preview').addEventListener('click', () => {
        openVideoPreview(notifVideos, idx, {
          selectedSet: new Set(),
          formatSelectId: 'setting-default-format',
        });
      });

      row.querySelector('.btn-wl-download').addEventListener('click', async () => {
        const downloadDir = await promptDownloadDestination('1 video');
        if (!downloadDir) return;
        const format = (state.settings && state.settings.defaultFormat) || 'nowm';
        await window.api.enqueue({ videos: [item], format, downloadDir });
        showToast(`Đã thêm "${item.title.slice(0, 35)}..." vào hàng đợi`, 'success');
      });
    });
  }
}

const FORMAT_LABELS = {
  nowm: 'MP4 Max (No WM)',
  nowm_2k: 'MP4 2K (No WM)',
  nowm_1080: 'MP4 1080p (No WM)',
  nowm_720: 'MP4 720p (No WM)',
  wm: 'MP4 (WM)',
  mp3: 'MP3',
};

function formatLabel(fmt) {
  return FORMAT_LABELS[fmt] || 'MP4 Max (No WM)';
}

function renderQueue() {
  const items = state.queue;
  const total = items.length;
  const downloading = items.filter((i) => i.status === 'downloading').length;
  const queued = items.filter((i) => i.status === 'queued').length;
  const done = items.filter((i) => i.status === 'done').length;
  const error = items.filter((i) => i.status === 'error').length;

  document.getElementById('stat-total').textContent = total;
  document.getElementById('stat-downloading').textContent = downloading;
  document.getElementById('stat-queued').textContent = queued;
  document.getElementById('stat-done').textContent = done;
  document.getElementById('stat-error').textContent = error;

  const activeCount = downloading + queued;
  const badge = document.getElementById('queue-badge');
  badge.textContent = activeCount;
  badge.classList.toggle('hidden', activeCount === 0);

  const listEl = document.getElementById('queue-list');
  if (!items.length) {
    listEl.innerHTML = '<div class="empty-state">Chưa có video nào trong hàng đợi tải.</div>';
    return;
  }

  listEl.innerHTML = items
    .map((item) => {
      const progressClass =
        item.status === 'done' ? 'done' : item.status === 'error' ? 'error' : '';
      const pct = item.status === 'done' ? 100 : item.percent || 0;
      const metaParts = [
        `@${escapeHtml(item.author || 'tiktok')}`,
        formatLabel(item.format),
        item.statusText,
      ];
      if (item.speed) metaParts.push(`⚡ ${escapeHtml(item.speed)}`);
      if (item.eta) metaParts.push(`⏱ ${escapeHtml(item.eta)}`);
      if (item.engine) metaParts.push(`[${escapeHtml(item.engine)}]`);

      return `
        <div class="queue-item" data-qid="${escapeHtml(item.queueId)}">
          <div class="queue-thumb">
            ${buildThumbImgHtml(item)}
          </div>
          <div class="queue-body">
            <div class="queue-top">
              <div class="queue-title" title="${escapeHtml(item.title)}">${escapeHtml(item.title)}</div>
            </div>
            <div class="queue-sub">${metaParts.join(' • ')}</div>
            ${
              item.error
                ? `<div class="error-hint" title="${escapeHtml(item.error)}">Lỗi: ${escapeHtml(
                    item.error.slice(0, 140)
                  )}</div>`
                : ''
            }
            <div class="progress-track">
              <div class="progress-fill ${progressClass}" style="width: ${pct}%"></div>
            </div>
          </div>
          <div class="queue-actions">
            ${
              item.status === 'done'
                ? `<button class="btn btn-secondary btn-sm btn-open-file" data-path="${escapeHtml(
                    item.filePath || ''
                  )}">📂 Mở File</button>`
                : ''
            }
            ${
              item.status === 'error' || item.status === 'cancelled'
                ? `<button class="btn btn-secondary btn-sm btn-retry" data-id="${escapeHtml(
                    item.queueId
                  )}">🔄 Thử Lại</button>`
                : ''
            }
            ${
              item.status === 'queued' || item.status === 'downloading'
                ? `<button class="btn btn-danger-ghost btn-sm btn-cancel" data-id="${escapeHtml(
                    item.queueId
                  )}">✕ Hủy</button>`
                : ''
            }
          </div>
        </div>
      `;
    })
    .join('');

  attachThumbFallbacks(listEl);

  listEl.querySelectorAll('.btn-open-file').forEach((btn) => {
    btn.addEventListener('click', () => window.api.showFileInFolder(btn.dataset.path));
  });
  listEl.querySelectorAll('.btn-retry').forEach((btn) => {
    btn.addEventListener('click', () => window.api.retryQueueItem(btn.dataset.id));
  });
  listEl.querySelectorAll('.btn-cancel').forEach((btn) => {
    btn.addEventListener('click', () => window.api.cancelQueueItem(btn.dataset.id));
  });
}

async function refreshBinaries() {
  try {
    const status = await window.api.checkBinaries();
    const dotY = document.getElementById('dot-ytdlp');
    const lblY = document.getElementById('label-ytdlp');
    const infoY = document.getElementById('setting-ytdlp-info');

    if (status.ytdlp.exists) {
      dotY.className = 'dot dot-ok';
      lblY.textContent = `yt-dlp: ${status.ytdlp.version || 'Sẵn sàng'}`;
      infoY.textContent = `Phiên bản: ${status.ytdlp.version} (${status.ytdlp.path})`;
    } else {
      dotY.className = 'dot dot-err';
      lblY.textContent = 'yt-dlp: Thiếu file';
      infoY.textContent = `Chưa tìm thấy tại ${status.ytdlp.path}`;
    }

    const dotF = document.getElementById('dot-ffmpeg');
    const lblF = document.getElementById('label-ffmpeg');
    const infoF = document.getElementById('setting-ffmpeg-info');

    if (status.ffmpeg.exists) {
      dotF.className = 'dot dot-ok';
      lblF.textContent = `ffmpeg: Sẵn sàng`;
      infoF.textContent = `Đã cài đặt (${status.ffmpeg.version || 'ok'})`;
    } else {
      dotF.className = 'dot dot-warn';
      lblF.textContent = 'ffmpeg: Chưa có';
      infoF.textContent = 'Chưa tìm thấy ffmpeg (cần khi xuất MP3)';
    }
  } catch (err) {
    console.error(err);
  }
}

function promptDownloadDestination(summaryText) {
  const settings = state.settings || {};
  const defaultDir = settings.downloadDir || '';
  if (settings.askDownloadDirBeforeStart === false) {
    return Promise.resolve(defaultDir);
  }

  const modal = document.getElementById('download-dir-modal');
  const summaryEl = document.getElementById('modal-download-summary');
  const dirInput = document.getElementById('modal-download-dir-input');
  const saveDefaultChk = document.getElementById('modal-save-as-default');
  const browseBtn = document.getElementById('btn-modal-browse-dir');
  const cancelBtn = document.getElementById('btn-modal-cancel');
  const useDefaultBtn = document.getElementById('btn-modal-use-default');
  const confirmBtn = document.getElementById('btn-modal-confirm');

  summaryEl.textContent = summaryText || 'Tải video';
  dirInput.value = defaultDir;
  saveDefaultChk.checked = false;
  modal.classList.remove('hidden');

  return new Promise((resolve) => {
    const cleanup = () => {
      modal.classList.add('hidden');
      browseBtn.removeEventListener('click', onBrowse);
      cancelBtn.removeEventListener('click', onCancel);
      useDefaultBtn.removeEventListener('click', onUseDefault);
      confirmBtn.removeEventListener('click', onConfirm);
      modal.removeEventListener('click', onBackdrop);
    };

    const onBrowse = async () => {
      const picked = await window.api.pickFolder();
      if (picked) {
        dirInput.value = picked;
      }
    };

    const onCancel = () => {
      cleanup();
      resolve(null);
    };

    const onUseDefault = () => {
      cleanup();
      resolve(defaultDir);
    };

    const onConfirm = async () => {
      const chosen = dirInput.value.trim() || defaultDir;
      if (saveDefaultChk.checked && chosen && chosen !== defaultDir) {
        const updated = await window.api.saveSettings({ downloadDir: chosen });
        populateSettingsUI(updated);
      }
      cleanup();
      resolve(chosen);
    };

    const onBackdrop = (e) => {
      if (e.target === modal) onCancel();
    };

    browseBtn.addEventListener('click', onBrowse);
    cancelBtn.addEventListener('click', onCancel);
    useDefaultBtn.addEventListener('click', onUseDefault);
    confirmBtn.addEventListener('click', onConfirm);
    modal.addEventListener('click', onBackdrop);
  });
}

const previewModalState = {
  items: [],
  index: 0,
  options: null,
  loadToken: 0,
  fallbackUrl: null,
  usedFallback: false,
  initialized: false,
};

function closeVideoPreview() {
  const modal = document.getElementById('video-preview-modal');
  const videoEl = document.getElementById('preview-video-el');
  previewModalState.loadToken += 1;
  videoEl.pause();
  videoEl.removeAttribute('src');
  videoEl.load();
  modal.classList.add('hidden');
}

function initVideoPreviewModal() {
  if (previewModalState.initialized) return;
  previewModalState.initialized = true;

  const modal = document.getElementById('video-preview-modal');
  const videoEl = document.getElementById('preview-video-el');
  const overlay = document.getElementById('preview-player-overlay');
  const statusEl = document.getElementById('preview-player-status');
  const selectChk = document.getElementById('preview-modal-select-chk');

  document.getElementById('btn-preview-close').addEventListener('click', closeVideoPreview);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeVideoPreview();
  });

  document.getElementById('btn-preview-prev').addEventListener('click', () => {
    if (previewModalState.index > 0) {
      openVideoPreview(previewModalState.items, previewModalState.index - 1, previewModalState.options);
    }
  });

  document.getElementById('btn-preview-next').addEventListener('click', () => {
    if (previewModalState.index < previewModalState.items.length - 1) {
      openVideoPreview(previewModalState.items, previewModalState.index + 1, previewModalState.options);
    }
  });

  selectChk.addEventListener('change', () => {
    const item = previewModalState.items[previewModalState.index];
    const opts = previewModalState.options;
    if (!item || !opts?.selectedSet) return;
    if (selectChk.checked) opts.selectedSet.add(item.url);
    else opts.selectedSet.delete(item.url);
    if (opts.onSelectionChanged) opts.onSelectionChanged();
  });

  document.getElementById('btn-preview-download-one').addEventListener('click', async () => {
    const item = previewModalState.items[previewModalState.index];
    if (!item) return;
    const downloadDir = await promptDownloadDestination('1 video');
    if (!downloadDir) return;
    const fmtId = previewModalState.options?.formatSelectId;
    const format = fmtId ? document.getElementById(fmtId).value : state.settings?.defaultFormat || 'nowm';
    await window.api.enqueue({ videos: [item], format, downloadDir });
    showToast(`Đã thêm "${(item.title || 'video').slice(0, 35)}..." vào hàng đợi`, 'success');
  });

  videoEl.addEventListener('error', () => {
    if (!videoEl.getAttribute('src')) return;
    if (previewModalState.fallbackUrl && !previewModalState.usedFallback) {
      previewModalState.usedFallback = true;
      overlay.className = 'preview-player-overlay';
      statusEl.textContent = 'Đang chuyển luồng phát dự phòng...';
      overlay.classList.remove('hidden');
      videoEl.src = previewModalState.fallbackUrl;
      videoEl.play().catch(() => {});
      return;
    }
    overlay.className = 'preview-player-overlay error';
    statusEl.textContent = 'Không phát được video này trực tiếp (bạn vẫn có thể bấm Tải Video Này).';
    overlay.classList.remove('hidden');
  });

  videoEl.addEventListener('canplay', () => {
    overlay.classList.add('hidden');
  });

  document.addEventListener('keydown', (e) => {
    if (modal.classList.contains('hidden')) return;
    if (e.key === 'Escape') {
      closeVideoPreview();
    } else if (e.key === 'ArrowLeft' && previewModalState.index > 0) {
      openVideoPreview(previewModalState.items, previewModalState.index - 1, previewModalState.options);
    } else if (e.key === 'ArrowRight' && previewModalState.index < previewModalState.items.length - 1) {
      openVideoPreview(previewModalState.items, previewModalState.index + 1, previewModalState.options);
    }
  });
}

async function openVideoPreview(items, index, options = {}) {
  initVideoPreviewModal();
  const item = items[index];
  if (!item) return;

  previewModalState.items = items;
  previewModalState.index = index;
  previewModalState.options = options;
  previewModalState.loadToken += 1;
  previewModalState.fallbackUrl = null;
  previewModalState.usedFallback = false;
  const myToken = previewModalState.loadToken;

  const modal = document.getElementById('video-preview-modal');
  const videoEl = document.getElementById('preview-video-el');
  const overlay = document.getElementById('preview-player-overlay');
  const statusEl = document.getElementById('preview-player-status');
  const enginePill = document.getElementById('preview-modal-engine');

  document.getElementById('preview-modal-index').textContent = `#${index + 1} / ${items.length}`;
  document.getElementById('preview-modal-author').textContent = `@${item.author || 'tiktok'}`;
  document.getElementById('preview-modal-title').textContent = item.title || item.url;

  const dur = formatDuration(item.duration);
  const views = formatNumber(item.playCount);
  const likes = formatNumber(item.diggCount);
  const dateStr = formatUploadDate(item.uploadTimestamp, item.id);
  const statsParts = [];
  if (dateStr) statsParts.push(`<span>📅 ${escapeHtml(dateStr)}</span>`);
  if (dur) statsParts.push(`<span>⏱ ${escapeHtml(dur)}</span>`);
  if (views) statsParts.push(`<span>👁 ${escapeHtml(views)}</span>`);
  if (likes) statsParts.push(`<span>♥ ${escapeHtml(likes)}</span>`);
  document.getElementById('preview-modal-stats').innerHTML = statsParts.join('');

  const selectChk = document.getElementById('preview-modal-select-chk');
  selectChk.checked = Boolean(options?.selectedSet?.has(item.url));
  document.getElementById('btn-preview-prev').disabled = index <= 0;
  document.getElementById('btn-preview-next').disabled = index >= items.length - 1;

  enginePill.classList.add('hidden');
  videoEl.pause();
  videoEl.removeAttribute('src');
  videoEl.load();
  overlay.className = 'preview-player-overlay';
  statusEl.textContent = '⏳ Đang lấy luồng phát video online...';
  overlay.classList.remove('hidden');
  modal.classList.remove('hidden');

  try {
    const stream = await window.api.getPreviewStream(item.url);
    if (myToken !== previewModalState.loadToken) return;

    previewModalState.fallbackUrl = stream.fallbackStreamUrl || null;
    if (stream.engine) {
      enginePill.textContent = `Nguồn: ${stream.engine}`;
      enginePill.classList.remove('hidden');
    }
    if (!item.title && stream.title) {
      document.getElementById('preview-modal-title').textContent = stream.title;
    }

    videoEl.src = stream.streamUrl;
    videoEl.play().catch(() => {});
  } catch (err) {
    if (myToken !== previewModalState.loadToken) return;
    overlay.className = 'preview-player-overlay error';
    statusEl.textContent = `Không tải được xem trước: ${err.message}`;
  }
}

function populateSettingsUI(settings) {
  state.settings = settings;
  document.getElementById('setting-download-dir').value = settings.downloadDir || '';
  document.getElementById('setting-default-format').value = settings.defaultFormat || 'nowm';
  document.getElementById('setting-concurrency').value = settings.concurrency || 3;
  document.getElementById('setting-ask-dir').checked = settings.askDownloadDirBeforeStart !== false;
  document.getElementById('setting-author-subfolder').checked = Boolean(settings.createAuthorSubfolder);
  document.getElementById('setting-skip-existing').checked = Boolean(settings.skipExisting);
  document.getElementById('setting-fallback-api').checked = Boolean(settings.useFallbackApi);
  document.getElementById('setting-cookie-mode').value = settings.cookieMode || 'none';
  document.getElementById('setting-cookie-file').value = settings.cookieFilePath || '';
  document.getElementById('cookie-file-group').classList.toggle('hidden', settings.cookieMode !== 'file');

  document.getElementById('batch-format').value = settings.defaultFormat || 'nowm';
  document.getElementById('channel-format').value = settings.defaultFormat || 'nowm';
  document.getElementById('idscan-format').value = settings.defaultFormat || 'nowm';
  document.getElementById('search-format').value = settings.defaultFormat || 'nowm';
}

async function init() {
  // Navigation
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Load settings & binaries & queue
  const [settings, queue, buildInfo, watchlistState] = await Promise.all([
    window.api.getSettings(),
    window.api.getQueue(),
    window.api.getBuildInfo(),
    window.api.getWatchlistState(),
  ]);
  populateSettingsUI(settings);
  renderBuildInfo(buildInfo);
  renderWatchlist(watchlistState);
  state.queue = queue;
  renderQueue();
  refreshBinaries();

  window.api.onQueueUpdate((snapshot) => {
    state.queue = snapshot;
    renderQueue();
  });

  window.api.onSearchProgress((msg) => {
    const el = document.getElementById('search-status');
    el.className = 'scan-status';
    el.textContent = msg;
    el.classList.remove('hidden');
  });

  window.api.onWatchlistUpdate((wlState) => {
    renderWatchlist(wlState);
  });

  window.api.onNavigateTab((tabId) => {
    if (tabId) switchTab(tabId);
  });

  window.api.onScanProgress((msg) => {
    const el = document.getElementById('scan-status');
    el.className = 'scan-status';
    el.textContent = msg;
    el.classList.remove('hidden');
  });

  window.api.onScanIdsProgress((msg) => {
    const el = document.getElementById('idscan-status');
    el.className = 'scan-status';
    el.textContent = msg;
    el.classList.remove('hidden');
  });

  document.getElementById('btn-open-download-dir').addEventListener('click', () => {
    window.api.openFolder();
  });

  // --- TAB 1: BATCH LINKS ---
  const batchTextarea = document.getElementById('batch-textarea');
  batchTextarea.addEventListener('input', updateBatchHint);

  document.getElementById('btn-paste-clipboard').addEventListener('click', async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text) return showToast('Clipboard đang trống', 'error');
      batchTextarea.value = batchTextarea.value.trim()
        ? `${batchTextarea.value.trim()}\n${text.trim()}`
        : text.trim();
      updateBatchHint();
    } catch (err) {
      showToast('Không đọc được clipboard', 'error');
    }
  });

  document.getElementById('btn-import-txt').addEventListener('click', async () => {
    const content = await window.api.pickLinksFile();
    if (!content) return;
    batchTextarea.value = batchTextarea.value.trim()
      ? `${batchTextarea.value.trim()}\n${content.trim()}`
      : content.trim();
    updateBatchHint();
  });

  document.getElementById('btn-clear-links').addEventListener('click', () => {
    batchTextarea.value = '';
    updateBatchHint();
    document.getElementById('batch-preview-wrap').classList.add('hidden');
  });

  document.getElementById('btn-download-now').addEventListener('click', async () => {
    const urls = parseLinksFromTextarea();
    if (!urls.length) {
      return showToast('Vui lòng dán ít nhất 1 link TikTok hợp lệ', 'error');
    }
    const downloadDir = await promptDownloadDestination(`${urls.length} link`);
    if (!downloadDir) return;

    const btn = document.getElementById('btn-download-now');
    const format = document.getElementById('batch-format').value;
    btn.disabled = true;
    btn.textContent = '⏳ Đang xử lý...';
    try {
      const { count, errors } = await window.api.enqueueFromText({
        text: urls.join('\n'),
        format,
        downloadDir,
      });
      if (count > 0) {
        showToast(`Đã thêm ${count} video vào hàng đợi tải`, 'success');
        switchTab('queue');
      }
      if (errors && errors.length) {
        showToast(`Lỗi: ${errors[0].error}`, 'error');
      }
    } catch (err) {
      showToast(`Lỗi: ${err.message}`, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '⬇ Tải Ngay Tất Cả';
    }
  });

  document.getElementById('btn-inspect-links').addEventListener('click', async () => {
    const urls = parseLinksFromTextarea();
    if (!urls.length) {
      return showToast('Vui lòng dán ít nhất 1 link TikTok hợp lệ', 'error');
    }

    const btn = document.getElementById('btn-inspect-links');
    btn.disabled = true;
    btn.textContent = '⏳ Đang phân tích...';
    try {
      const { results, errors } = await window.api.inspectUrls(urls.join('\n'));
      state.batchItems = results;
      state.batchSelected = new Set(results.map((r) => r.url));
      const errEl = document.getElementById('batch-preview-errors');
      if (errors.length) {
        errEl.textContent = `${errors.length} link không đọc được (${errors[0].error.slice(0, 80)})`;
        errEl.title = errors.map((e) => `${e.url}: ${e.error}`).join('\n');
        errEl.classList.remove('hidden');
      } else {
        errEl.classList.add('hidden');
      }
      renderBatchPreview();
    } catch (err) {
      showToast(`Lỗi phân tích: ${err.message}`, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '🔍 Phân Tích Trước';
    }
  });

  document.getElementById('btn-batch-select-all').addEventListener('click', () => {
    state.batchSelected = new Set(state.batchItems.map((i) => i.url));
    renderBatchPreview();
  });

  document.getElementById('btn-batch-deselect-all').addEventListener('click', () => {
    state.batchSelected.clear();
    renderBatchPreview();
  });

  document.getElementById('btn-batch-download-selected').addEventListener('click', async () => {
    const selected = state.batchItems.filter((i) => state.batchSelected.has(i.url));
    if (!selected.length) return showToast('Chưa chọn video nào', 'error');
    const downloadDir = await promptDownloadDestination(`${selected.length} video`);
    if (!downloadDir) return;
    const format = document.getElementById('batch-format').value;
    const count = await window.api.enqueue({ videos: selected, format, downloadDir });
    showToast(`Đã thêm ${count} video vào hàng đợi`, 'success');
    switchTab('queue');
  });

  // --- TAB 2: CHANNEL SCANNER ---
  const resetChannelPostFilter = () => {
    state.channelPostFilter = {
      keyword: '',
      dateFrom: '',
      dateTo: '',
      minViews: 0,
      durationRange: 'all',
      sortBy: 'default',
    };
    document.getElementById('channel-filter').value = '';
    document.getElementById('channel-post-date-from').value = '';
    document.getElementById('channel-post-date-to').value = '';
    document.getElementById('channel-post-min-views').value = '0';
    document.getElementById('channel-post-duration').value = 'all';
    document.getElementById('channel-post-sort').value = 'default';
  };

  document.getElementById('btn-channel-clear-dates').addEventListener('click', () => {
    document.getElementById('channel-date-from').value = '';
    document.getElementById('channel-date-to').value = '';
    document.getElementById('channel-pre-min-views').value = '0';
    document.getElementById('channel-pre-duration').value = 'all';
    document.getElementById('channel-pre-keyword').value = '';
  });

  document.getElementById('btn-scan-channel').addEventListener('click', async () => {
    const input = document.getElementById('channel-input').value.trim();
    const limit = Number(document.getElementById('channel-limit').value);
    if (!input) return showToast('Vui lòng nhập @username hoặc link kênh TikTok', 'error');

    let preFilter = null;
    try {
      const df = document.getElementById('channel-date-from').value;
      const dt = document.getElementById('channel-date-to').value;
      if (df && dt && df > dt) {
        return showToast('Ngày bắt đầu không thể lớn hơn ngày kết thúc', 'error');
      }
      const startTs = df ? Math.floor(new Date(`${df}T00:00:00`).getTime() / 1000) : 0;
      const endTs = dt ? Math.floor(new Date(`${dt}T23:59:59.999`).getTime() / 1000) : 0;
      const minViews = Number(document.getElementById('channel-pre-min-views').value) || 0;
      const durationRange = document.getElementById('channel-pre-duration').value || 'all';
      const includeKeyword = document.getElementById('channel-pre-keyword').value.trim();
      if (startTs || endTs || minViews || durationRange !== 'all' || includeKeyword) {
        preFilter = { startTs, endTs, minViews, durationRange, includeKeyword };
      }
    } catch (err) {
      return showToast(err.message, 'error');
    }

    const btn = document.getElementById('btn-scan-channel');
    const statusEl = document.getElementById('scan-status');
    btn.disabled = true;
    btn.textContent = '⏳ Đang quét...';
    statusEl.className = 'scan-status';
    statusEl.textContent = 'Đang kết nối tới TikTok để quét danh sách video...';
    statusEl.classList.remove('hidden');

    try {
      const res = await window.api.scanChannel({ input, limit, preFilter });
      state.channelItems = res.videos || [];
      state.channelSelected = new Set(state.channelItems.map((v) => v.url));
      state.channelFilter = '';
      state.channelDisplayLimit = 120;
      resetChannelPostFilter();
      document.getElementById('channel-result-name').textContent = `@${res.username}`;
      document.getElementById('channel-engine-badge').textContent = `Nguồn: ${res.engine}`;
      if (res.emptyReason) {
        statusEl.textContent = res.emptyReason;
      } else {
        statusEl.textContent = res.partialError
          ? `Quét được ${state.channelItems.length} video của @${res.username} (dừng sớm: ${res.partialError}).`
          : `Quét xong! Tìm thấy ${state.channelItems.length} video của @${res.username}.`;
      }
      renderChannelResults();
    } catch (err) {
      statusEl.className = 'scan-status error';
      statusEl.textContent = `Không quét được kênh: ${err.message}`;
    } finally {
      btn.disabled = false;
      btn.textContent = '🔎 Quét Kênh';
    }
  });

  const applyGridCols = (cols) => {
    state.gridCols = cols;
    localStorage.setItem('tikdown_grid_cols', cols);
    document.getElementById('channel-grid-cols').value = cols;
    document.getElementById('batch-grid-cols').value = cols;
    document.getElementById('idscan-grid-cols').value = cols;
    document.getElementById('search-grid-cols').value = cols;
    if (state.channelItems.length) renderChannelResults();
    if (state.batchItems.length) renderBatchPreview();
    if (state.idScanItems.length) renderIdScanResults();
    if (state.searchItems.length) renderSearchResults();
  };

  document.getElementById('channel-grid-cols').value = state.gridCols;
  document.getElementById('batch-grid-cols').value = state.gridCols;
  document.getElementById('idscan-grid-cols').value = state.gridCols;
  document.getElementById('search-grid-cols').value = state.gridCols;
  document.getElementById('channel-grid-cols').addEventListener('change', (e) => applyGridCols(e.target.value));
  document.getElementById('batch-grid-cols').addEventListener('change', (e) => applyGridCols(e.target.value));
  document.getElementById('idscan-grid-cols').addEventListener('change', (e) => applyGridCols(e.target.value));
  document.getElementById('search-grid-cols').addEventListener('change', (e) => applyGridCols(e.target.value));

  document.querySelectorAll('#channel-view-toggle .view-toggle-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.channelViewMode = btn.dataset.view;
      document.querySelectorAll('#channel-view-toggle .view-toggle-btn').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      document
        .getElementById('channel-grid-cols')
        .classList.toggle('hidden', state.channelViewMode === 'list');
      renderChannelResults();
    });
  });

  const syncChannelPostFilter = () => {
    state.channelPostFilter = {
      keyword: document.getElementById('channel-filter').value,
      dateFrom: document.getElementById('channel-post-date-from').value,
      dateTo: document.getElementById('channel-post-date-to').value,
      minViews: Number(document.getElementById('channel-post-min-views').value) || 0,
      durationRange: document.getElementById('channel-post-duration').value || 'all',
      sortBy: document.getElementById('channel-post-sort').value || 'default',
    };
    state.channelDisplayLimit = 120;
    renderChannelResults();
  };

  document.getElementById('channel-filter').addEventListener('input', syncChannelPostFilter);
  document.getElementById('channel-post-date-from').addEventListener('change', syncChannelPostFilter);
  document.getElementById('channel-post-date-to').addEventListener('change', syncChannelPostFilter);
  document.getElementById('channel-post-min-views').addEventListener('change', syncChannelPostFilter);
  document.getElementById('channel-post-duration').addEventListener('change', syncChannelPostFilter);
  document.getElementById('channel-post-sort').addEventListener('change', syncChannelPostFilter);
  document.getElementById('btn-channel-post-reset').addEventListener('click', () => {
    resetChannelPostFilter();
    state.channelDisplayLimit = 120;
    renderChannelResults();
  });

  document.getElementById('btn-channel-load-more').addEventListener('click', () => {
    state.channelDisplayLimit += 120;
    renderChannelResults();
  });

  document.getElementById('btn-channel-show-all').addEventListener('click', () => {
    state.channelDisplayLimit = Math.max(state.channelFilteredItems.length, 10000);
    renderChannelResults();
  });

  document.getElementById('btn-channel-select-all').addEventListener('click', () => {
    state.channelFilteredItems.forEach((i) => state.channelSelected.add(i.url));
    renderChannelResults();
  });

  document.getElementById('btn-channel-deselect-all').addEventListener('click', () => {
    state.channelFilteredItems.forEach((i) => state.channelSelected.delete(i.url));
    renderChannelResults();
  });

  document.getElementById('btn-channel-download-selected').addEventListener('click', async () => {
    const selected = state.channelFilteredItems.filter((i) => state.channelSelected.has(i.url));
    if (!selected.length) return showToast('Chưa chọn video nào để tải', 'error');
    const downloadDir = await promptDownloadDestination(`${selected.length} video`);
    if (!downloadDir) return;
    const format = document.getElementById('channel-format').value;
    const count = await window.api.enqueue({ videos: selected, format, downloadDir });
    showToast(`Đã đưa ${count} video vào hàng đợi tải`, 'success');
    switchTab('queue');
  });

  // --- TAB 2B: CHANNEL + IDS ---
  const idScanTextarea = document.getElementById('idscan-ids');
  idScanTextarea.addEventListener('input', updateIdScanHint);

  document.getElementById('btn-idscan-paste').addEventListener('click', async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text) return showToast('Clipboard đang trống', 'error');
      idScanTextarea.value = idScanTextarea.value.trim()
        ? `${idScanTextarea.value.trim()}\n${text.trim()}`
        : text.trim();
      updateIdScanHint();
    } catch (_) {
      showToast('Không đọc được clipboard', 'error');
    }
  });

  document.getElementById('btn-idscan-import').addEventListener('click', async () => {
    const content = await window.api.pickLinksFile();
    if (!content) return;
    idScanTextarea.value = idScanTextarea.value.trim()
      ? `${idScanTextarea.value.trim()}\n${content.trim()}`
      : content.trim();
    updateIdScanHint();
  });

  document.getElementById('btn-idscan-clear').addEventListener('click', () => {
    idScanTextarea.value = '';
    updateIdScanHint();
    document.getElementById('idscan-results-wrap').classList.add('hidden');
    document.getElementById('idscan-status').classList.add('hidden');
  });

  document.getElementById('btn-idscan-scan').addEventListener('click', async () => {
    const channelInput = document.getElementById('idscan-channel').value.trim();
    const idsText = idScanTextarea.value.trim();
    if (!channelInput) return showToast('Vui lòng nhập link kênh hoặc @username', 'error');
    if (!parseIdsCount()) return showToast('Vui lòng nhập ít nhất 1 ID video hợp lệ', 'error');

    const btn = document.getElementById('btn-idscan-scan');
    const statusEl = document.getElementById('idscan-status');
    btn.disabled = true;
    btn.textContent = '⏳ Đang quét...';
    statusEl.className = 'scan-status';
    statusEl.textContent = 'Đang quét thông tin video theo danh sách ID...';
    statusEl.classList.remove('hidden');

    try {
      const { username, results, errors } = await window.api.scanByIds({ channelInput, idsText });
      state.idScanItems = results || [];
      state.idScanSelected = new Set(state.idScanItems.map((i) => i.url));
      const errEl = document.getElementById('idscan-error-hint');
      if (errors && errors.length) {
        errEl.textContent = `${errors.length} ID lỗi (${errors[0].id})`;
        errEl.title = errors.map((e) => `${e.id}: ${e.error}`).join('\n');
        errEl.classList.remove('hidden');
      } else {
        errEl.classList.add('hidden');
      }
      statusEl.textContent = `Đã quét xong ${state.idScanItems.length} video trên kênh @${username}.`;
      renderIdScanResults();
    } catch (err) {
      statusEl.className = 'scan-status error';
      statusEl.textContent = `Lỗi quét theo ID: ${err.message}`;
    } finally {
      btn.disabled = false;
      btn.textContent = '🔎 Quét Video Theo ID';
    }
  });

  document.getElementById('btn-idscan-download-now').addEventListener('click', async () => {
    const channelInput = document.getElementById('idscan-channel').value.trim();
    const idsText = idScanTextarea.value.trim();
    if (!channelInput) return showToast('Vui lòng nhập link kênh hoặc @username', 'error');
    const idCount = parseIdsCount();
    if (!idCount) return showToast('Vui lòng nhập ít nhất 1 ID video hợp lệ', 'error');
    const downloadDir = await promptDownloadDestination(`${idCount} video`);
    if (!downloadDir) return;
    const format = document.getElementById('idscan-format').value;
    try {
      const { count } = await window.api.enqueueByIds({ channelInput, idsText, format, downloadDir });
      showToast(`Đã thêm ${count} video vào hàng đợi tải`, 'success');
      switchTab('queue');
    } catch (err) {
      showToast(`Lỗi: ${err.message}`, 'error');
    }
  });

  document.querySelectorAll('#idscan-view-toggle .view-toggle-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.idScanViewMode = btn.dataset.view;
      document.querySelectorAll('#idscan-view-toggle .view-toggle-btn').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      document
        .getElementById('idscan-grid-cols')
        .classList.toggle('hidden', state.idScanViewMode === 'list');
      renderIdScanResults();
    });
  });

  document.getElementById('btn-idscan-select-all').addEventListener('click', () => {
    state.idScanSelected = new Set(state.idScanItems.map((i) => i.url));
    renderIdScanResults();
  });

  document.getElementById('btn-idscan-deselect-all').addEventListener('click', () => {
    state.idScanSelected.clear();
    renderIdScanResults();
  });

  document.getElementById('btn-idscan-download-selected').addEventListener('click', async () => {
    const selected = state.idScanItems.filter((i) => state.idScanSelected.has(i.url));
    if (!selected.length) return showToast('Chưa chọn video nào để tải', 'error');
    const downloadDir = await promptDownloadDestination(`${selected.length} video`);
    if (!downloadDir) return;
    const format = document.getElementById('idscan-format').value;
    const count = await window.api.enqueue({ videos: selected, format, downloadDir });
    showToast(`Đã đưa ${count} video vào hàng đợi tải`, 'success');
    switchTab('queue');
  });

  // --- TAB: SEARCH VIDEOS ---
  const searchQueryInput = document.getElementById('search-query');
  const resetSearchPostFilter = () => {
    state.searchPostFilter = {
      keyword: '',
      dateFrom: '',
      dateTo: '',
      minViews: 0,
      durationRange: 'all',
      sortBy: 'default',
    };
    document.getElementById('search-post-keyword').value = '';
    document.getElementById('search-post-date-from').value = '';
    document.getElementById('search-post-date-to').value = '';
    document.getElementById('search-post-min-views').value = '0';
    document.getElementById('search-post-duration').value = 'all';
    document.getElementById('search-post-sort').value = 'default';
  };

  document.getElementById('btn-search-pre-reset').addEventListener('click', () => {
    resetPreFilterInputs('search-pre');
  });

  const runSearch = async () => {
    const query = searchQueryInput.value.trim();
    const mode = document.getElementById('search-mode').value;
    const limit = Number(document.getElementById('search-limit').value) || 50;
    const statusEl = document.getElementById('search-status');
    const btn = document.getElementById('btn-search-videos');

    if (!query) return showToast('Vui lòng nhập từ khóa hoặc #hashtag', 'error');

    let preFilter = null;
    try {
      preFilter = readPreFilterFromInputs('search-pre');
    } catch (err) {
      return showToast(err.message, 'error');
    }

    btn.disabled = true;
    btn.textContent = '⏳ Đang tìm...';
    statusEl.className = 'scan-status';
    statusEl.textContent = `Đang tìm kiếm "${query}"...`;
    statusEl.classList.remove('hidden');

    try {
      const res = await window.api.searchVideos({ query, mode, limit, preFilter });
      state.searchItems = res.videos || [];
      state.searchSelected = new Set(state.searchItems.map((v) => v.url));
      state.searchTags = res.matchedTags || [];
      state.searchActiveTag = res.activeTag || '';
      resetSearchPostFilter();

      document.getElementById('search-title').textContent = res.activeTag
        ? `Kết quả #${res.activeTag} (${state.searchItems.length} video)`
        : `Kết quả tìm kiếm "${query}" (${state.searchItems.length} video)`;
      const badge = document.getElementById('search-source-badge');
      badge.textContent = res.resolvedMode === 'hashtag' ? 'Chế độ: Hashtag' : 'Chế độ: Từ khóa';
      badge.classList.remove('hidden');

      if (!state.searchItems.length) {
        statusEl.className = 'scan-status error';
        statusEl.textContent =
          res.emptyReason || `Không tìm thấy video nào khớp "${query}". Hãy thử từ khóa hoặc #hashtag khác.`;
        state.searchTags = res.matchedTags || [];
      } else {
        statusEl.className = 'scan-status success';
        statusEl.textContent = `Tìm thấy ${state.searchItems.length} video${res.activeTag ? ` từ hashtag #${res.activeTag}` : ''}.`;
      }

      renderSearchTagsBar();
      renderSearchResults();
    } catch (err) {
      statusEl.className = 'scan-status error';
      statusEl.textContent = `Lỗi tìm kiếm: ${err.message}`;
      showToast(`Lỗi tìm kiếm: ${err.message}`, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '🔍 Tìm Kiếm';
    }
  };

  const syncSearchPostFilter = () => {
    state.searchPostFilter = {
      keyword: document.getElementById('search-post-keyword').value,
      dateFrom: document.getElementById('search-post-date-from').value,
      dateTo: document.getElementById('search-post-date-to').value,
      minViews: Number(document.getElementById('search-post-min-views').value) || 0,
      durationRange: document.getElementById('search-post-duration').value || 'all',
      sortBy: document.getElementById('search-post-sort').value || 'default',
    };
    renderSearchResults();
  };

  document.getElementById('search-post-keyword').addEventListener('input', syncSearchPostFilter);
  document.getElementById('search-post-date-from').addEventListener('change', syncSearchPostFilter);
  document.getElementById('search-post-date-to').addEventListener('change', syncSearchPostFilter);
  document.getElementById('search-post-min-views').addEventListener('change', syncSearchPostFilter);
  document.getElementById('search-post-duration').addEventListener('change', syncSearchPostFilter);
  document.getElementById('search-post-sort').addEventListener('change', syncSearchPostFilter);
  document.getElementById('btn-search-post-reset').addEventListener('click', () => {
    resetSearchPostFilter();
    renderSearchResults();
  });

  document.getElementById('btn-search-videos').addEventListener('click', runSearch);
  searchQueryInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') runSearch();
  });

  document.querySelectorAll('#search-view-toggle .view-toggle-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.searchViewMode = btn.dataset.view;
      document.querySelectorAll('#search-view-toggle .view-toggle-btn').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      document
        .getElementById('search-grid-cols')
        .classList.toggle('hidden', state.searchViewMode === 'list');
      renderSearchResults();
    });
  });

  document.getElementById('btn-search-select-all').addEventListener('click', () => {
    state.searchFilteredItems.forEach((i) => state.searchSelected.add(i.url));
    renderSearchResults();
  });

  document.getElementById('btn-search-deselect-all').addEventListener('click', () => {
    state.searchFilteredItems.forEach((i) => state.searchSelected.delete(i.url));
    renderSearchResults();
  });

  document.getElementById('btn-search-download-selected').addEventListener('click', async () => {
    const selected = state.searchFilteredItems.filter((i) => state.searchSelected.has(i.url));
    if (!selected.length) return showToast('Chưa chọn video nào để tải', 'error');
    const downloadDir = await promptDownloadDestination(`${selected.length} video`);
    if (!downloadDir) return;
    const format = document.getElementById('search-format').value;
    const count = await window.api.enqueue({ videos: selected, format, downloadDir });
    showToast(`Đã đưa ${count} video vào hàng đợi tải`, 'success');
    switchTab('queue');
  });

  // --- TAB: WATCHLIST MONITOR ---
  document.getElementById('btn-watchlist-add').addEventListener('click', async () => {
    const channelsInput = document.getElementById('watchlist-channels-input').value.trim();
    const keywordsText = document.getElementById('watchlist-keywords-input').value.trim();
    if (!channelsInput) {
      return showToast('Vui lòng nhập ít nhất 1 kênh hoặc link TikTok', 'error');
    }
    try {
      const res = await window.api.addWatchlistChannels({ channelsInput, keywordsText });
      document.getElementById('watchlist-channels-input').value = '';
      renderWatchlist(res.state);
      showToast(
        `Đã thêm ${res.addedCount} kênh mới${res.updatedCount ? `, cập nhật ${res.updatedCount} kênh` : ''}`,
        'success'
      );
    } catch (err) {
      showToast(`Không thêm được kênh: ${err.message}`, 'error');
    }
  });

  const saveWatchlistConfig = async () => {
    const nextState = await window.api.updateWatchlistConfig({
      enabled: document.getElementById('watchlist-enabled').checked,
      intervalMinutes: Number(document.getElementById('watchlist-interval').value) || 15,
      autoDownloadMatched: document.getElementById('watchlist-auto-dl').checked,
    });
    renderWatchlist(nextState);
  };

  document.getElementById('watchlist-enabled').addEventListener('change', saveWatchlistConfig);
  document.getElementById('watchlist-interval').addEventListener('change', saveWatchlistConfig);
  document.getElementById('watchlist-auto-dl').addEventListener('change', saveWatchlistConfig);

  document.getElementById('btn-watchlist-check-now').addEventListener('click', async () => {
    try {
      const res = await window.api.checkWatchlistNow();
      const nextState = res && res.state ? res.state : res;
      const newCount = res && typeof res.newMatchedCount === 'number' ? res.newMatchedCount : 0;
      renderWatchlist(nextState);
      showToast(
        newCount > 0
          ? `Phát hiện ${newCount} video mới khớp từ khóa!`
          : 'Đã kiểm tra xong, chưa có video mới khớp điều kiện.',
        newCount > 0 ? 'success' : 'info'
      );
    } catch (err) {
      showToast(`Lỗi kiểm tra kênh: ${err.message}`, 'error');
    }
  });

  document.getElementById('btn-watchlist-mark-read').addEventListener('click', async () => {
    const nextState = await window.api.markWatchlistRead();
    renderWatchlist(nextState);
  });

  document.getElementById('btn-watchlist-clear-notifs').addEventListener('click', async () => {
    const nextState = await window.api.clearWatchlistNotifications();
    renderWatchlist(nextState);
  });

  // --- TAB 3: QUEUE ---
  document.getElementById('btn-clear-finished').addEventListener('click', () => {
    window.api.clearFinishedQueue();
  });

  document.getElementById('btn-cancel-all').addEventListener('click', () => {
    window.api.cancelAllQueue();
  });

  // --- TAB 4: SETTINGS ---
  document.getElementById('setting-cookie-mode').addEventListener('change', (e) => {
    document.getElementById('cookie-file-group').classList.toggle('hidden', e.target.value !== 'file');
  });

  document.getElementById('btn-pick-folder').addEventListener('click', async () => {
    const folder = await window.api.pickFolder();
    if (folder) document.getElementById('setting-download-dir').value = folder;
  });

  document.getElementById('btn-pick-cookie-file').addEventListener('click', async () => {
    const file = await window.api.pickCookieFile();
    if (file) document.getElementById('setting-cookie-file').value = file;
  });

  document.getElementById('btn-save-settings').addEventListener('click', async () => {
    const updated = await window.api.saveSettings({
      downloadDir: document.getElementById('setting-download-dir').value.trim(),
      defaultFormat: document.getElementById('setting-default-format').value,
      concurrency: Number(document.getElementById('setting-concurrency').value) || 3,
      askDownloadDirBeforeStart: document.getElementById('setting-ask-dir').checked,
      createAuthorSubfolder: document.getElementById('setting-author-subfolder').checked,
      skipExisting: document.getElementById('setting-skip-existing').checked,
      useFallbackApi: document.getElementById('setting-fallback-api').checked,
      cookieMode: document.getElementById('setting-cookie-mode').value,
      cookieFilePath: document.getElementById('setting-cookie-file').value.trim(),
    });
    populateSettingsUI(updated);
    showToast('Đã lưu cài đặt!', 'success');
  });

  document.querySelectorAll('.btn-copy').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(btn.dataset.copy || '');
        showToast(`Đã sao chép: ${btn.dataset.copy}`, 'success');
      } catch (_) {
        showToast('Không sao chép được vào clipboard', 'error');
      }
    });
  });

  document.getElementById('btn-update-ytdlp').addEventListener('click', async () => {
    const btn = document.getElementById('btn-update-ytdlp');
    btn.disabled = true;
    btn.textContent = '⏳ Đang cập nhật...';
    try {
      const res = await window.api.updateYtdlp();
      showToast(`yt-dlp: ${res.version || 'Đã cập nhật'}`, 'success');
      await refreshBinaries();
    } catch (err) {
      showToast(`Lỗi cập nhật yt-dlp: ${err.message}`, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '🔄 Cập Nhật yt-dlp';
    }
  });
}

init();
