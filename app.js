// ============================================================
// ПРЕСЕТЫ — впишите свои .ogg файлы из папки sounds/
// ============================================================
const PRESETS = [
  { name: 'Удар (тяжёлый)', category: 'Удары', file: 'sounds/impactPunch_heavy_000.ogg' },
  { name: 'Пластина (тяжёлая)', category: 'Удары', file: 'sounds/impactPlate_heavy_000.ogg' },
  { name: 'Колокол (тяжёлый)', category: 'Металл', file: 'sounds/impactBell_heavy_000.ogg' },
  { name: 'Стекло (тяжёлое)', category: 'Прочее', file: 'sounds/impactGlass_heavy_001.ogg' },
];

// Студийные цвета категорий звуков
const CATEGORY_COLORS = {
  'Удары': '#D46A5E',
  'Механика': '#4BA3B5',
  'Металл': '#4BA3B5',
  'Природа': '#5EA88A',
  'Магия': '#927BB8',
  'Интерфейс': '#CFA048',
  'Прочее': '#927BB8',
};
const DEFAULT_CATEGORY_COLOR = '#4BA3B5';

function getCategoryColor(category) {
  return CATEGORY_COLORS[category] || DEFAULT_CATEGORY_COLOR;
}

function getClipColor(clip) {
  const cat = clip.category || PRESETS.find(p => p.file === clip.file)?.category;
  return getCategoryColor(cat);
}

function hexToRgba(hex, alpha) {
  const n = parseInt(hex.replace('#', ''), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

// ============================================================
// МАСШТАБ И БАЗОВЫЕ НАСТРОЙКИ ТАЙМЛАЙНА
// ============================================================
const PX_PER_SEC = 250; // 250 пикселей = 1 секунда
const RULER_MIN_SEC = 6;   // минимальная ширина линейки в секундах
const CLIP_HEADER_H = 20;  // высота заголовка внутри карточки клипа

// ============================================================
// КЭШ БУФЕРОВ — каждый файл декодируется только раз
// ============================================================
const bufferCache = {};
const pendingLoads = {};

const audioCtx = new (window.AudioContext || window.webkitAudioContext)();

async function loadBuffer(file) {
  if (bufferCache[file]) return bufferCache[file];
  if (pendingLoads[file]) return pendingLoads[file];

  pendingLoads[file] = (async () => {
    const res = await fetch(file);
    const decoded = await audioCtx.decodeAudioData(await res.arrayBuffer());
    bufferCache[file] = decoded;
    delete pendingLoads[file];
    return decoded;
  })();

  return pendingLoads[file];
}

// ============================================================
// МОДЕЛЬ ДАННЫХ: массив клипов, число дорожек и выбранный клип
// ============================================================
let clips = [];          // { id, name, file, trackIndex, delay, pitch, vol, filter }
let trackCount = 2;      // явное количество дорожек (по умолчанию 2)
let selectedClipId = null;
let nextClipId = 1;

// Возвращает выбранный объект клипа или null
function getSelectedClip() {
  return clips.find(c => c.id === selectedClipId) || null;
}

// Возвращает длительность клипа в секундах (с учётом pitch)
function getClipDuration(clip) {
  const buf = bufferCache[clip.file];
  return buf ? buf.duration / clip.pitch : 120 / PX_PER_SEC;
}

// Проверяет пересечение по времени с уже стоящими клипами на дорожке
function hasOverlap(trackIndex, startSec, durSec, excludeClipId = null) {
  const endSec = startSec + durSec;
  for (const c of clips) {
    if (c.trackIndex !== trackIndex || c.id === excludeClipId) continue;
    const cEnd = c.delay + getClipDuration(c);
    if (startSec < cEnd - 0.001 && endSec > c.delay + 0.001) {
      return true;
    }
  }
  return false;
}

// Общая длительность микса по всем клипам
function getMixDuration() {
  let maxEnd = 0;
  for (const clip of clips) {
    const buf = bufferCache[clip.file];
    if (!buf) continue;
    maxEnd = Math.max(maxEnd, clip.delay + buf.duration / clip.pitch);
  }
  return maxEnd;
}

// ============================================================
// ЭЛЕМЕНТЫ DOM
// ============================================================
const playBtn = document.getElementById('playBtn');
const downloadBtn = document.getElementById('downloadBtn');
const deleteClipBtn = document.getElementById('deleteClipBtn');
const addTrackBtn = document.getElementById('addTrackBtn');

const pitchCtrl = document.getElementById('pitchCtrl');
const volCtrl = document.getElementById('volCtrl');
const filterCtrl = document.getElementById('filterCtrl');
const delayCtrl = document.getElementById('delayCtrl');
const pitchVal = document.getElementById('pitchVal');
const volVal = document.getElementById('volVal');
const filterVal = document.getElementById('filterVal');
const activeClipName = document.getElementById('activeClipName');

const timelineWrap = document.getElementById('timelineWrap');
const trackLabelsCol = document.getElementById('trackLabelsCol');
const tracksRight = document.getElementById('tracksRight');
const timeRuler = document.getElementById('timeRuler');
const tracksContainer = document.getElementById('tracksContainer');
const newTrackLane = document.getElementById('newTrackLane');
const dragGuideLeft = document.getElementById('dragGuideLeft');
const dragGuideRight = document.getElementById('dragGuideRight');
const playhead = document.getElementById('playhead');

const layoutEl = document.querySelector('.layout');
const sidebarCloseBtn = document.getElementById('sidebarCloseBtn');
const sidebarOpenBtn = document.getElementById('sidebarOpenBtn');
const dismissRotateBtn = document.getElementById('dismissRotateBtn');

// Сворачивание / разворачивание левой панели на компактных экранах
function toggleSidebar(collapsed) {
  if (!layoutEl) return;
  const shouldCollapse = typeof collapsed === 'boolean'
    ? collapsed
    : !layoutEl.classList.contains('sidebar-collapsed');
  layoutEl.classList.toggle('sidebar-collapsed', shouldCollapse);
}

if (sidebarCloseBtn) {
  sidebarCloseBtn.addEventListener('click', () => toggleSidebar(true));
}
if (sidebarOpenBtn) {
  sidebarOpenBtn.addEventListener('click', () => toggleSidebar(false));
}

// Скрытие оверлея поворота экрана в портретном режиме
if (dismissRotateBtn) {
  dismissRotateBtn.addEventListener('click', () => {
    document.body.classList.add('allow-portrait');
    requestAnimationFrame(() => renderTimeline());
  });
}

// Перерисовка волн при изменении высоты дорожек (поворот экрана / ресайз окна)
let lastRenderedLaneH = 0;
let resizeRaf = null;
function handleViewportResize() {
  cancelAnimationFrame(resizeRaf);
  resizeRaf = requestAnimationFrame(() => {
    const lane = tracksContainer.querySelector('.track-lane');
    const curH = lane ? lane.clientHeight : 0;
    if (curH > 0 && curH !== lastRenderedLaneH) {
      renderTimeline();
    }
  });
}
window.addEventListener('resize', handleViewportResize);
window.addEventListener('orientationchange', handleViewportResize);

// ============================================================
// ШКАЛА ВРЕМЕНИ — динамически расширяется под самый правый клип
// ============================================================
let lastRulerSec = 0;

function buildRuler(extraEndSec = 0) {
  const maxEnd = Math.max(getMixDuration(), extraEndSec);
  const totalSec = Math.max(RULER_MIN_SEC, Math.ceil(maxEnd) + 1);
  if (totalSec === lastRulerSec && timeRuler.children.length > 0) return;
  lastRulerSec = totalSec;

  const totalPx = totalSec * PX_PER_SEC;

  timeRuler.innerHTML = '';
  for (let t = 0; t <= totalSec; t += 0.5) {
    const mark = document.createElement('span');
    mark.className = 'ruler-mark';
    mark.style.left = (t * PX_PER_SEC) + 'px';
    mark.textContent = t.toFixed(1) + 's';
    timeRuler.appendChild(mark);
  }

  timeRuler.style.minWidth = totalPx + 'px';
  tracksRight.style.minWidth = totalPx + 'px';
}

// ============================================================
// ОТРИСОВКА ВОЛНЫ НА CANVAS
// ============================================================
function buildWaveCanvas(buf, canvasW, canvasH, waveColor = '#4BA3B5') {
  const cv = document.createElement('canvas');
  cv.width = canvasW;
  cv.height = canvasH;
  const cx = cv.getContext('2d');

  const data = buf.getChannelData(0);
  const step = Math.max(1, Math.ceil(data.length / canvasW));
  const mid = canvasH / 2;

  // Фон canvas остаётся прозрачным, чтобы просвечивала вертикальная сетка дорожки
  cx.strokeStyle = waveColor;
  cx.lineWidth = 1;
  cx.beginPath();

  for (let x = 0; x < canvasW; x++) {
    let min = 1, max = -1;
    for (let s = 0; s < step; s++) {
      const v = data[x * step + s] || 0;
      if (v < min) min = v;
      if (v > max) max = v;
    }
    cx.moveTo(x, mid + min * mid);
    cx.lineTo(x, mid + max * mid);
  }
  cx.stroke();
  return cv;
}

// Создаёт DOM-элемент блока волны для одного клипа
function createWaveBlock(clip, trackH) {
  const buf = bufferCache[clip.file];
  const durPx = Math.max(10, Math.round(getClipDuration(clip) * PX_PER_SEC));
  const leftPx = Math.round(clip.delay * PX_PER_SEC);
  const H = (trackH > 0 ? trackH : 120) - 4;
  const waveH = Math.max(20, H - CLIP_HEADER_H);
  const catColor = getClipColor(clip);

  const block = document.createElement('div');
  block.className = 'wave-block' + (clip.id === selectedClipId ? ' selected' : '');
  block.dataset.clipId = clip.id;
  block.title = clip.name; // полное название при наведении
  block.style.left = leftPx + 'px';
  block.style.width = durPx + 'px';
  block.style.setProperty('--clip-color', catColor);
  block.style.setProperty('--clip-header-muted', hexToRgba(catColor, 0.34));
  block.style.setProperty('--clip-bg-muted', hexToRgba(catColor, 0.05));
  block.style.setProperty('--clip-bg-selected', hexToRgba(catColor, 0.12));

  // Компактный заголовок сверху карточки
  const header = document.createElement('div');
  header.className = 'clip-header';
  header.textContent = clip.name;
  block.appendChild(header);

  // Волна занимает оставшуюся нижнюю часть карточки
  if (buf) {
    block.appendChild(buildWaveCanvas(buf, durPx, waveH, catColor));
  }

  makeDraggable(block, clip);
  return block;
}

// Перерисовывает один клип (например при изменении pitch)
function refreshClipBlock(clip) {
  const old = tracksContainer.querySelector(`.wave-block[data-clip-id="${clip.id}"]`);
  if (!old || !old.parentElement) return;
  const trackEl = old.parentElement;
  const fresh = createWaveBlock(clip, trackEl.clientHeight);
  trackEl.replaceChild(fresh, old);
}

const SVG_CLOSE_ICON = `
  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
    <path d="M4 4l8 8M12 4l-8 8"/>
  </svg>`;

// ============================================================
// РЕНДЕР ДОРОЖЕК И КЛИПОВ
// ============================================================
function deleteTrack(k) {
  if (trackCount <= 1) return; // минимум 1 дорожка должна оставаться

  const selected = getSelectedClip();
  if (selected && selected.trackIndex === k) {
    selectedClipId = null;
  }

  // Удаляем клипы с удалённой дорожки и сдвигаем нижние дорожки вверх
  clips = clips.filter(c => c.trackIndex !== k);
  for (const c of clips) {
    if (c.trackIndex > k) c.trackIndex -= 1;
  }

  trackCount -= 1;
  renderTimeline();
}

function renderTimeline() {
  const selectedClip = getSelectedClip();

  // --- Левая колонка: статичные подписи «Дорожка 1», «Дорожка 2»... ---
  trackLabelsCol.innerHTML = '';

  const spacer = document.createElement('div');
  spacer.className = 'ruler-spacer';
  trackLabelsCol.appendChild(spacer);

  for (let i = 0; i < trackCount; i++) {
    const isActive = selectedClip && selectedClip.trackIndex === i;

    const labelEl = document.createElement('div');
    labelEl.className = 'track-label' + (isActive ? ' active' : '');
    labelEl.dataset.trackIndex = i;

    const nameEl = document.createElement('span');
    nameEl.className = 'track-name';
    nameEl.textContent = `Дорожка ${i + 1}`;
    labelEl.appendChild(nameEl);

    if (trackCount > 1) {
      const delTrackBtn = document.createElement('button');
      delTrackBtn.type = 'button';
      delTrackBtn.className = 'btn-delete-track';
      delTrackBtn.title = `Удалить Дорожка ${i + 1}`;
      delTrackBtn.innerHTML = SVG_CLOSE_ICON;
      delTrackBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        deleteTrack(i);
      });
      labelEl.appendChild(delTrackBtn);
    }

    trackLabelsCol.appendChild(labelEl);
  }

  // Лейбл временной новой дорожки (виден только во время перетаскивания пресета)
  const newLbl = document.createElement('div');
  newLbl.className = 'new-track-label';
  newLbl.textContent = '+ Новая';
  trackLabelsCol.appendChild(newLbl);

  // --- Правая часть: дорожки и блоки волн ---
  tracksContainer.innerHTML = '';
  let measuredLaneH = 0;
  for (let i = 0; i < trackCount; i++) {
    const trackEl = document.createElement('div');
    trackEl.className = 'track-lane';
    trackEl.dataset.trackIndex = i;
    tracksContainer.appendChild(trackEl);

    const trackClips = clips.filter(c => c.trackIndex === i);
    const laneH = trackEl.clientHeight || 120;
    measuredLaneH = laneH;
    for (const clip of trackClips) {
      trackEl.appendChild(createWaveBlock(clip, laneH));
    }
  }
  if (measuredLaneH > 0) lastRenderedLaneH = measuredLaneH;

  buildRuler();
  updateControlsPanel();
}

// Кнопка «+ Добавить дорожку»
addTrackBtn.addEventListener('click', () => {
  trackCount++;
  renderTimeline();
});

// ============================================================
// ВЫДЕЛЕНИЕ КЛИПА И УПРАВЛЕНИЕ ПАНЕЛЬЮ ПАРАМЕТРОВ
// ============================================================
function selectClip(clipId) {
  selectedClipId = clipId;
  const selected = getSelectedClip();

  // Обновляем только классы (не пересоздаём DOM, чтобы не сломать pointerCapture при drag)
  tracksContainer.querySelectorAll('.wave-block').forEach(el => {
    el.classList.toggle('selected', Number(el.dataset.clipId) === selectedClipId);
  });
  trackLabelsCol.querySelectorAll('.track-label').forEach(el => {
    const idx = Number(el.dataset.trackIndex);
    el.classList.toggle('active', Boolean(selected && selected.trackIndex === idx));
  });

  updateControlsPanel();
}

function updateControlsPanel() {
  const clip = getSelectedClip();
  const hasClip = Boolean(clip);

  pitchCtrl.disabled = !hasClip;
  volCtrl.disabled = !hasClip;
  filterCtrl.disabled = !hasClip;
  delayCtrl.disabled = !hasClip;
  deleteClipBtn.disabled = !hasClip;

  if (!clip) {
    activeClipName.textContent = 'клип не выбран';
    activeClipName.title = '';
    pitchCtrl.value = 1.0;
    volCtrl.value = 1.0;
    filterCtrl.value = 100;
    delayCtrl.value = 0;
    pitchVal.textContent = '1.0';
    volVal.textContent = '1.0';
    filterVal.textContent = '100%';
    return;
  }

  const filterPct = clip.filter ?? 100;
  activeClipName.textContent = `${clip.name} (Дорожка ${clip.trackIndex + 1})`;
  activeClipName.title = activeClipName.textContent;
  pitchCtrl.value = clip.pitch;
  volCtrl.value = clip.vol;
  filterCtrl.value = filterPct;
  delayCtrl.value = Number(clip.delay.toFixed(2));
  pitchVal.textContent = clip.pitch;
  volVal.textContent = clip.vol;
  filterVal.textContent = `${filterPct}%`;
}

// Обработчики панели параметров
pitchCtrl.addEventListener('input', () => {
  const clip = getSelectedClip();
  if (!clip) return;
  clip.pitch = parseFloat(pitchCtrl.value);
  pitchVal.textContent = pitchCtrl.value;
  refreshClipBlock(clip);
  buildRuler();
});

volCtrl.addEventListener('input', () => {
  const clip = getSelectedClip();
  if (!clip) return;
  clip.vol = parseFloat(volCtrl.value);
  volVal.textContent = volCtrl.value;
});

filterCtrl.addEventListener('input', () => {
  const clip = getSelectedClip();
  if (!clip) return;
  clip.filter = parseInt(filterCtrl.value, 10);
  filterVal.textContent = `${clip.filter}%`;
});

delayCtrl.addEventListener('input', () => {
  const clip = getSelectedClip();
  if (!clip) return;
  const sec = Math.max(0, parseFloat(delayCtrl.value) || 0);
  clip.delay = sec;

  const block = tracksContainer.querySelector(`.wave-block[data-clip-id="${clip.id}"]`);
  if (block) block.style.left = Math.round(sec * PX_PER_SEC) + 'px';
  buildRuler();
});

// ============================================================
// УДАЛЕНИЕ ВЫБРАННОГО КЛИПА (кнопка + Delete/Backspace)
// ============================================================
function deleteSelectedClip() {
  if (selectedClipId === null) return;
  clips = clips.filter(c => c.id !== selectedClipId);
  selectedClipId = null;
  renderTimeline();
}

deleteClipBtn.addEventListener('click', deleteSelectedClip);

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Delete' && e.key !== 'Backspace') return;
  // Не удаляем клип, пока пользователь редактирует поле ввода
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (selectedClipId !== null) {
    e.preventDefault();
    deleteSelectedClip();
  }
});

// ============================================================
// DRAG КЛИПА МЕЖДУ ДОРОЖКАМИ И ПО ВРЕМЕНИ (с проверкой коллизий)
// ============================================================
let clipDropGhost = null;

function ensureClipDropGhost() {
  if (!clipDropGhost) {
    clipDropGhost = document.createElement('div');
    clipDropGhost.className = 'clip-drop-ghost';
  }
  return clipDropGhost;
}

function makeDraggable(block, clip) {
  let startX = 0, startY = 0, origLeft = 0, origTrack = clip.trackIndex;
  let pointerActive = false, hasMoved = false;
  let targetTrack = clip.trackIndex, candidateDelay = clip.delay;
  let isCollision = false;

  function cleanupDragUI() {
    block.classList.remove('dragging', 'invalid');
    block.style.transform = '';
    dragGuideLeft.style.display = 'none';
    dragGuideRight.style.display = 'none';
    if (clipDropGhost && clipDropGhost.parentElement) clipDropGhost.remove();
    tracksContainer.querySelectorAll('.track-lane').forEach(el => {
      el.classList.remove('drag-target', 'drag-target-invalid');
    });
  }

  block.addEventListener('pointerdown', (e) => {
    if (e.cancelable) e.preventDefault();
    e.stopPropagation();
    selectClip(clip.id);

    pointerActive = true;
    hasMoved = false;
    startX = e.clientX;
    startY = e.clientY;
    origLeft = Math.round(clip.delay * PX_PER_SEC);
    origTrack = clip.trackIndex;
    targetTrack = clip.trackIndex;
    candidateDelay = clip.delay;
    isCollision = false;

    try {
      block.setPointerCapture(e.pointerId);
    } catch (_) {
      // Игнорируем ошибку захвата на некоторых мобильных браузерах
    }
  });

  block.addEventListener('pointermove', (e) => {
    if (!pointerActive) return;

    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (!hasMoved && Math.abs(dx) < 3 && Math.abs(dy) < 3) return;

    hasMoved = true;
    block.classList.add('dragging');

    // По горизонтали двигаем плавно через left
    const newLeft = Math.max(0, origLeft + dx);
    candidateDelay = newLeft / PX_PER_SEC;
    block.style.left = newLeft + 'px';

    // Определяем целевую дорожку по положению курсора относительно .track-lane
    const lanes = Array.from(tracksContainer.querySelectorAll('.track-lane'));
    if (lanes.length === 0) return;

    if (e.clientY < lanes[0].getBoundingClientRect().top) {
      targetTrack = 0;
    } else if (e.clientY > lanes[lanes.length - 1].getBoundingClientRect().bottom) {
      targetTrack = lanes.length - 1;
    } else {
      for (let i = 0; i < lanes.length; i++) {
        const r = lanes[i].getBoundingClientRect();
        if (e.clientY >= r.top && e.clientY <= r.bottom) {
          targetTrack = i;
          break;
        }
      }
    }

    // По вертикали резко привязываемся (перескакиваем) ровно на целевую дорожку
    const snapY = lanes[targetTrack].offsetTop - lanes[origTrack].offsetTop;
    block.style.transform = snapY === 0 ? '' : `translateY(${snapY}px)`;

    const durSec = getClipDuration(clip);
    const durPx = Math.max(10, Math.round(durSec * PX_PER_SEC));
    isCollision = hasOverlap(targetTrack, candidateDelay, durSec, clip.id);
    block.classList.toggle('invalid', isCollision);

    // Вертикальные пунктирные направляющие адаптируются под высоту всех дорожек
    const guidesTop = tracksContainer.offsetTop;
    const guidesH = tracksContainer.offsetHeight;
    dragGuideLeft.style.top = guidesTop + 'px';
    dragGuideLeft.style.height = guidesH + 'px';
    dragGuideLeft.style.left = newLeft + 'px';
    dragGuideLeft.style.display = 'block';

    dragGuideRight.style.top = guidesTop + 'px';
    dragGuideRight.style.height = guidesH + 'px';
    dragGuideRight.style.left = (newLeft + durPx) + 'px';
    dragGuideRight.style.display = 'block';

    // Подсветка целевой дорожки и силуэт
    lanes.forEach((lane, idx) => {
      lane.classList.toggle('drag-target', idx === targetTrack && !isCollision);
      lane.classList.toggle('drag-target-invalid', idx === targetTrack && isCollision);
    });

    const catColor = getClipColor(clip);
    const ghost = ensureClipDropGhost();
    ghost.classList.toggle('invalid', isCollision);
    ghost.style.left = newLeft + 'px';
    ghost.style.width = durPx + 'px';
    ghost.style.borderColor = catColor;
    ghost.style.backgroundColor = hexToRgba(catColor, 0.14);
    if (ghost.parentElement !== lanes[targetTrack]) {
      lanes[targetTrack].appendChild(ghost);
    }

    if (clip.id === selectedClipId) {
      delayCtrl.value = candidateDelay.toFixed(2);
    }
    buildRuler(candidateDelay + durSec);
  });

  function finishDrag(cancelled) {
    if (!pointerActive) return;
    pointerActive = false;
    cleanupDragUI();

    if (!hasMoved) return;

    if (cancelled || isCollision) {
      // Коллизия или отмена — возвращаем клип и поле задержки на прежнее место
      block.style.left = origLeft + 'px';
      if (clip.id === selectedClipId) {
        delayCtrl.value = Number(clip.delay.toFixed(2));
      }
      buildRuler();
      return;
    }

    clip.trackIndex = targetTrack;
    clip.delay = candidateDelay;
    selectedClipId = clip.id;
    renderTimeline();
  }

  block.addEventListener('pointerup', () => finishDrag(false));
  block.addEventListener('pointercancel', () => finishDrag(true));
}

// ============================================================
// ДОБАВЛЕНИЕ КЛИПОВ (клик слева и Drag-and-Drop с силуэтом)
// ============================================================
async function addClip(preset, trackIndex, delay) {
  if (audioCtx.state !== 'running') await audioCtx.resume();
  await loadBuffer(preset.file);

  if (trackIndex >= trackCount) {
    trackCount = trackIndex + 1;
  }

  const clip = {
    id: nextClipId++,
    name: preset.name,
    category: preset.category,
    file: preset.file,
    trackIndex,
    delay,
    pitch: 1.0,
    vol: 1.0,
    filter: 100,
  };
  clips.push(clip);
  selectedClipId = clip.id;
  renderTimeline();
}

// Клик по пресету: первая свободная дорожка (или новая снизу) с delay = 0
async function addClipByClick(preset) {
  if (audioCtx.state !== 'running') await audioCtx.resume();
  const buf = await loadBuffer(preset.file);

  let targetTrack = -1;
  // Сначала ищем полностью пустую дорожку
  for (let i = 0; i < trackCount; i++) {
    if (!clips.some(c => c.trackIndex === i)) {
      targetTrack = i;
      break;
    }
  }
  // Иначе ищем дорожку, свободную в начале (delay = 0)
  if (targetTrack === -1) {
    for (let i = 0; i < trackCount; i++) {
      if (!hasOverlap(i, 0, buf.duration)) {
        targetTrack = i;
        break;
      }
    }
  }
  // Если все заняты — создаём новую дорожку снизу
  if (targetTrack === -1) targetTrack = trackCount;

  await addClip(preset, targetTrack, 0.0);
}

// --- Ghost preview при перетаскивании пресета из списка ---
let dragPreset = null;
let ghostEl = null;
let ghostVisible = false;
let ghostTargetTrack = 0;
let ghostTargetDelay = 0;

function ensureGhostEl() {
  if (!ghostEl) {
    ghostEl = document.createElement('div');
    ghostEl.className = 'ghost-block';
  }
  return ghostEl;
}

function hideGhost() {
  ghostVisible = false;
  if (ghostEl && ghostEl.parentElement) ghostEl.remove();
}

function endPresetDrag() {
  hideGhost();
  dragPreset = null;
  timelineWrap.classList.remove('dragging-preset');
}

timelineWrap.addEventListener('dragover', (e) => {
  if (!dragPreset) return;

  const trackAreas = Array.from(tracksContainer.querySelectorAll('.track-lane'));
  const laneCount = trackAreas.length;
  if (laneCount === 0) return;

  // Над линейкой времени силуэт и drop не активны
  const firstTop = trackAreas[0].getBoundingClientRect().top;
  if (e.clientY < firstTop) {
    hideGhost();
    return;
  }

  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';

  const rightRect = tracksRight.getBoundingClientRect();
  const x = Math.max(0, e.clientX - rightRect.left);
  const delaySec = Math.max(0, x / PX_PER_SEC);

  // Если звук ещё не в кэше — временная ширина 120px
  const cached = bufferCache[dragPreset.file];
  const widthPx = cached ? Math.max(10, Math.round(cached.duration * PX_PER_SEC)) : 120;
  const durSec = cached ? cached.duration : widthPx / PX_PER_SEC;

  let hoverTrack = -1;
  for (let i = 0; i < laneCount; i++) {
    const r = trackAreas[i].getBoundingClientRect();
    if (e.clientY >= r.top && e.clientY <= r.bottom) {
      hoverTrack = i;
      break;
    }
  }

  // Над занятым звуком ИЛИ ниже всех дорожек -> перепрыгиваем вниз на новую дорожку
  if (hoverTrack === -1 || hasOverlap(hoverTrack, delaySec, durSec)) {
    ghostTargetTrack = laneCount;
  } else {
    ghostTargetTrack = hoverTrack;
  }
  ghostTargetDelay = delaySec;
  ghostVisible = true;

  const targetContainer = ghostTargetTrack < laneCount ? trackAreas[ghostTargetTrack] : newTrackLane;
  const catColor = getCategoryColor(dragPreset.category);
  const ghost = ensureGhostEl();
  ghost.textContent = dragPreset.name;
  ghost.style.left = Math.round(delaySec * PX_PER_SEC) + 'px';
  ghost.style.width = widthPx + 'px';
  ghost.style.borderColor = catColor;
  ghost.style.backgroundColor = hexToRgba(catColor, 0.16);

  if (ghost.parentElement !== targetContainer) {
    targetContainer.appendChild(ghost);
  }
});

timelineWrap.addEventListener('dragleave', (e) => {
  if (!dragPreset) return;
  const r = timelineWrap.getBoundingClientRect();
  if (
    (e.clientX === 0 && e.clientY === 0) ||
    e.clientX <= r.left || e.clientX >= r.right ||
    e.clientY <= r.top || e.clientY >= r.bottom
  ) {
    hideGhost();
  }
});

timelineWrap.addEventListener('drop', async (e) => {
  if (!dragPreset || !ghostVisible) return;
  e.preventDefault();
  const preset = dragPreset;
  const track = ghostTargetTrack;
  const delay = ghostTargetDelay;

  endPresetDrag();
  await addClip(preset, track, delay);
});

// ============================================================
// ЛЕВАЯ ПАНЕЛЬ ПРЕСЕТОВ И ПРЕДПРОСЛУШИВАНИЕ
// ============================================================
async function previewSound(file) {
  if (audioCtx.state !== 'running') await audioCtx.resume();
  const buf = await loadBuffer(file);
  const src = audioCtx.createBufferSource();
  src.buffer = buf;
  src.connect(audioCtx.destination);
  src.start();
}

const SVG_PLAY_ICON = `
  <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    <path d="M4.5 3v10l8-5-8-5z"/>
  </svg>`;

const SVG_PLUS_ICON = `
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
    <path d="M8 3.2v9.6M3.2 8h9.6"/>
  </svg>`;

const SVG_CHEVRON_ICON = `
  <svg class="folder-chevron" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M6 4l4 4-4 4"/>
  </svg>`;

const SVG_FOLDER_ICON = `
  <svg class="folder-icon" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true">
    <path d="M2 4.2a1 1 0 0 1 1-1h3.2l1.3 1.5H13a1 1 0 0 1 1 1v6.3a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4.2z"/>
  </svg>`;

const presetSearch = document.getElementById('presetSearch');
const allCategories = [...new Set(PRESETS.map(p => p.category))];
const openCategories = new Set(allCategories.slice(0, 2)); // первые 2 папки открыты по умолчанию

function buildPresetList() {
  const list = document.getElementById('presetList');
  const query = presetSearch.value.trim().toLowerCase();
  list.innerHTML = '';

  let renderedCount = 0;

  allCategories.forEach(cat => {
    const items = PRESETS.filter(p =>
      p.category === cat && (!query || p.name.toLowerCase().includes(query))
    );
    if (items.length === 0) return;

    renderedCount += items.length;
    const isOpen = query ? true : openCategories.has(cat);
    const catColor = getCategoryColor(cat);

    const groupEl = document.createElement('div');
    groupEl.className = 'folder-group' + (isOpen ? ' open' : '');

    // Заголовок папки-аккордеона
    const headerBtn = document.createElement('button');
    headerBtn.type = 'button';
    headerBtn.className = 'folder-header';
    headerBtn.innerHTML = `${SVG_CHEVRON_ICON}${SVG_FOLDER_ICON}<span class="category-stripe"></span><span class="folder-title"></span><span class="folder-count">${items.length}</span>`;
    headerBtn.querySelector('.category-stripe').style.background = catColor;
    headerBtn.querySelector('.folder-title').textContent = cat;
    headerBtn.addEventListener('click', () => {
      if (openCategories.has(cat)) openCategories.delete(cat);
      else openCategories.add(cat);
      groupEl.classList.toggle('open');
    });

    const itemsWrap = document.createElement('div');
    itemsWrap.className = 'folder-items';

    items.forEach(preset => {
      const item = document.createElement('div');
      item.className = 'preset-item';
      item.draggable = true;

      item.addEventListener('dragstart', (e) => {
        dragPreset = preset;
        e.dataTransfer.effectAllowed = 'copy';
        e.dataTransfer.setData('text/plain', preset.file);
        requestAnimationFrame(() => timelineWrap.classList.add('dragging-preset'));
      });
      item.addEventListener('dragend', endPresetDrag);

      const previewBtn = document.createElement('button');
      previewBtn.className = 'btn-preview';
      previewBtn.title = 'Прослушать';
      previewBtn.innerHTML = SVG_PLAY_ICON;
      previewBtn.onclick = (e) => { e.stopPropagation(); previewSound(preset.file); };

      const stripeEl = document.createElement('span');
      stripeEl.className = 'category-stripe';
      stripeEl.style.background = catColor;

      const nameEl = document.createElement('span');
      nameEl.className = 'preset-name';
      nameEl.textContent = preset.name;

      const addBtn = document.createElement('button');
      addBtn.className = 'btn-add-preset';
      addBtn.title = 'Добавить звук на дорожку';
      addBtn.innerHTML = SVG_PLUS_ICON;
      addBtn.onclick = (e) => { e.stopPropagation(); addClipByClick(preset); };

      item.appendChild(previewBtn);
      item.appendChild(stripeEl);
      item.appendChild(nameEl);
      item.appendChild(addBtn);
      itemsWrap.appendChild(item);

      item.addEventListener('click', () => addClipByClick(preset));
    });

    groupEl.appendChild(headerBtn);
    groupEl.appendChild(itemsWrap);
    list.appendChild(groupEl);
  });

  if (renderedCount === 0) {
    const emptyEl = document.createElement('div');
    emptyEl.className = 'preset-empty';
    emptyEl.textContent = 'Ничего не найдено';
    list.appendChild(emptyEl);
  }
}

presetSearch.addEventListener('input', buildPresetList);
buildPresetList();

// ============================================================
// ИНИЦИАЛИЗАЦИЯ И ФОНОВАЯ ПРЕДЗАГРУЗКА ПРЕСЕТОВ
// ============================================================
(async () => {
  // Стартовые клипы на первых двух дорожках
  if (PRESETS.length >= 1) {
    await loadBuffer(PRESETS[0].file);
    clips.push({ id: nextClipId++, name: PRESETS[0].name, category: PRESETS[0].category, file: PRESETS[0].file, trackIndex: 0, delay: 0.0, pitch: 1.0, vol: 1.0, filter: 100 });
  }
  if (PRESETS.length >= 2) {
    await loadBuffer(PRESETS[1].file);
    clips.push({ id: nextClipId++, name: PRESETS[1].name, category: PRESETS[1].category, file: PRESETS[1].file, trackIndex: 1, delay: 0.0, pitch: 1.0, vol: 0.8, filter: 100 });
  }

  selectedClipId = clips[0]?.id ?? null;
  requestAnimationFrame(() => {
    renderTimeline();
    console.log('Foleyra: звуки готовы!');
  });

  // Фоново кэшируем все остальные пресеты, чтобы знать их длительность при перетаскивании
  Promise.allSettled(PRESETS.map(p => loadBuffer(p.file)));
})();

// ============================================================
// PLAYHEAD — бегущая линия при воспроизведении
// ============================================================
let playheadRaf = null;
let playStartTime = 0;
let mixDuration = 0;

function startPlayhead(duration) {
  mixDuration = duration;
  playStartTime = audioCtx.currentTime;

  cancelAnimationFrame(playheadRaf);
  playhead.style.left = '0px';
  playhead.style.display = 'block';

  function frame() {
    const elapsed = audioCtx.currentTime - playStartTime;
    if (elapsed >= mixDuration) {
      playhead.style.display = 'none';
      return;
    }
    playhead.style.left = Math.round(elapsed * PX_PER_SEC) + 'px';
    playheadRaf = requestAnimationFrame(frame);
  }
  playheadRaf = requestAnimationFrame(frame);
}

// ------------------------------------------------------------------
// 1. УНИВЕРСАЛЬНАЯ СБОРКА ЗВУКА (цикл по всем clips)
// ------------------------------------------------------------------
function setupAudioGraph(ctx, destination) {
  const now = ctx.currentTime;
  let maxEnd = 0;

  for (const clip of clips) {
    const buf = bufferCache[clip.file];
    if (!buf) continue;

    const start = now + clip.delay;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = clip.pitch;

    // Фильтр резкости / глухоты (экспоненциальная шкала 250 Гц .. 20 000 Гц)
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    const filterPct = clip.filter ?? 100;
    const freq = 250 * Math.pow(20000 / 250, filterPct / 100);
    filter.frequency.setValueAtTime(freq, start);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(clip.vol, start);
    const dur = buf.duration / src.playbackRate.value;
    gain.gain.setValueAtTime(clip.vol, start + Math.max(0, dur - 0.2));
    gain.gain.linearRampToValueAtTime(0, start + dur);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(destination);
    src.start(start);

    maxEnd = Math.max(maxEnd, clip.delay + dur);
  }

  return maxEnd;
}

// ------------------------------------------------------------------
// 2. ВОСПРОИЗВЕДЕНИЕ В КОЛОНКИ
// ------------------------------------------------------------------
playBtn.addEventListener('click', async () => {
  if (clips.length === 0) return;
  if (audioCtx.state !== 'running') await audioCtx.resume();
  const dur = setupAudioGraph(audioCtx, audioCtx.destination);
  if (dur > 0) startPlayhead(dur);
});

// ------------------------------------------------------------------
// 3. ЭКСПОРТ И СКАЧИВАНИЕ В .WAV
// ------------------------------------------------------------------
downloadBtn.addEventListener('click', async () => {
  if (clips.length === 0) return;

  // На всякий случай убедимся, что все буферы декодированы
  await Promise.all(clips.map(c => loadBuffer(c.file)));

  const estDuration = getMixDuration() + 0.5;
  if (estDuration <= 0.5) return;

  const sampleRate = 44100;
  const offlineCtx = new OfflineAudioContext(2, Math.ceil(sampleRate * estDuration), sampleRate);

  const totalDuration = setupAudioGraph(offlineCtx, offlineCtx.destination);
  if (totalDuration <= 0) return;

  const renderedBuffer = await offlineCtx.startRendering();
  const wavBlob = bufferToWave(renderedBuffer, totalDuration);

  const url = URL.createObjectURL(wavBlob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'custom_sound.wav';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
});

// Вспомогательная функция: заголовок WAV (RIFF/PCM) — НЕ МЕНЯТЬ
function bufferToWave(abuffer, totalDuration) {
  const numOfChan = abuffer.numberOfChannels;
  const length = Math.floor(totalDuration * abuffer.sampleRate * numOfChan * 2 + 44);
  const out = new DataView(new ArrayBuffer(length));
  const channels = [];
  let sample = 0, offset = 0, pos = 0;

  function setUint16(data) { out.setUint16(pos, data, true); pos += 2; }
  function setUint32(data) { out.setUint32(pos, data, true); pos += 4; }

  setUint32(0x46464952); // "RIFF"
  setUint32(length - 8);
  setUint32(0x45564157); // "WAVE"
  setUint32(0x20746d66); // "fmt "
  setUint32(16);
  setUint16(1);
  setUint16(numOfChan);
  setUint32(abuffer.sampleRate);
  setUint32(abuffer.sampleRate * 2 * numOfChan);
  setUint16(numOfChan * 2);
  setUint16(16);
  setUint32(0x61746164); // "data"
  setUint32(length - pos - 4);

  for (let i = 0; i < numOfChan; i++) channels.push(abuffer.getChannelData(i));

  const totalSamples = Math.floor(totalDuration * abuffer.sampleRate);
  while (offset < totalSamples) {
    for (let i = 0; i < numOfChan; i++) {
      sample = Math.max(-1, Math.min(1, channels[i][offset]));
      sample = (0.5 + sample < 0 ? sample * 32768 : sample * 32767) | 0;
      out.setInt16(pos, sample, true);
      pos += 2;
    }
    offset++;
  }
  return new Blob([out.buffer], { type: 'audio/wav' });
}
