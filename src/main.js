/* ============================================
   GitBoat — Main Application Entry
   State Machine: LANDING → LOADING → PROFILE
   Profile has two modes: single boat, or compare (two boats)
   ============================================ */

import './styles/main.css';
import * as THREE from 'three';
import { gsap } from 'gsap';
import {
  initOceanScene,
  setCameraForProfile,
  setCameraForLanding,
  getScene,
  onRenderUpdate,
  offRenderUpdate,
  toggleNightMode,
} from './scene/OceanScene.js';
import { buildBoat, disposeBoat } from './boat/BoatBuilder.js';
import {
  updateBoatAnimation,
  playEntranceAnimation,
  playExitAnimation,
  createWake,
  highlightPart,
  unhighlightPart,
} from './boat/BoatAnimator.js';
import { fetchSailorData, isValidUsername, getToken, setToken } from './api/github.js';
import { compareStats, STAT_DEFS } from './compare.js';
import { toggleAudio } from './scene/AudioEngine.js';

// ── App State ──
const AppState = {
  LANDING: 'LANDING',
  LOADING: 'LOADING',
  PROFILE: 'PROFILE',
};

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const MIN_LOADING_MS = reducedMotion ? 0 : 900; // keep the loader from flashing

// Boat placement: single boat at the origin. In compare mode the first sailor sits on
// the left of the screen (−x), matching the table's left column; 18 units apart keeps
// the right boat's trailing fleet clear of the left boat's bow.
const SINGLE_POSITION = [{ x: 0, z: 0 }];
const COMPARE_POSITIONS = [{ x: -9, z: 0 }, { x: 9, z: 0 }];
const SIDE_CLASSES = ['a', 'b'];

let currentState = AppState.LANDING;
let boats = []; // [{ group, wake, callback, label }]
let sailors = []; // [{ profile, stats }] — one, or two in compare mode
let labelCallback = null;
let isSearching = false;
let searchToken = 0; // invalidates stale searches (e.g. user hit Back mid-load)

const isCompare = () => sailors.length === 2;

// ── DOM References ──
const screens = {
  landing: document.getElementById('landing'),
  loading: document.getElementById('loading'),
  profile: document.getElementById('profile'),
};

const $ = (id) => document.getElementById(id);
const dom = {
  canvas: $('ocean-canvas'),
  searchForm: $('search-form'),
  usernameInput: $('username-input'),
  compareInput: $('compare-input'),
  compareWrapper: $('compare-wrapper'),
  compareToggle: $('compare-toggle'),
  setSailBtn: $('set-sail-btn'),
  setSailText: $('set-sail-text'),
  subtitleEl: $('subtitle-typewriter'),
  loadingText: $('loading-text'),
  backBtn: $('back-btn'),
  tryAgainBtn: $('try-again-btn'),
  profileCard: $('profile-card'),
  singleView: $('single-view'),
  compareView: $('compare-view'),
  compareHeader: $('compare-header'),
  compareTable: $('compare-table'),
  compareVerdict: $('compare-verdict'),
  errorCard: $('error-card'),
  errorMessage: $('error-message'),
  profileAvatar: $('profile-avatar'),
  profileName: $('profile-name'),
  profileBio: $('profile-bio'),
  statsGrid: $('stats-grid'),
  legendBtn: $('legend-btn'),
  legendPanel: $('legend-panel'),
  themeToggleBtn: $('theme-toggle-btn'),
  themeIconSun: $('theme-icon-sun'),
  themeIconMoon: $('theme-icon-moon'),
  snapshotBtn: $('snapshot-btn'),
  audioBtn: $('audio-btn'),
  tokenInput: $('token-input'),
  tokenSaveBtn: $('token-save-btn'),
  tokenClearBtn: $('token-clear-btn'),
  tokenStatus: $('token-status'),
  boatLabels: $('boat-labels'),
};

const dur = (seconds) => (reducedMotion ? 0 : seconds);

const escapeHtml = (str) =>
  String(str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// ── State Transitions ──
function switchScreen(newState) {
  Object.values(screens).forEach((screen) => screen.classList.remove('active'));
  if (newState !== AppState.LOADING) stopLoadingMessages();
  dom.boatLabels.classList.toggle('visible', newState === AppState.PROFILE && isCompare());

  currentState = newState;
  switch (newState) {
    case AppState.LANDING:
      screens.landing.classList.add('active');
      dom.errorCard.style.display = 'none';
      dom.profileCard.style.display = '';
      setCameraForLanding();
      break;
    case AppState.LOADING:
      screens.loading.classList.add('active');
      startLoadingMessages();
      break;
    case AppState.PROFILE:
      screens.profile.classList.add('active');
      setCameraForProfile(isCompare() ? 'compare' : 'single');
      break;
  }
}

// ── Typewriter Effect ──
const subtitleText = 'Your GitHub story, told at sea.';
let typewriterTimer = null;

function startTypewriter() {
  clearInterval(typewriterTimer);
  if (reducedMotion) {
    dom.subtitleEl.textContent = subtitleText;
    return;
  }

  let index = 0;
  dom.subtitleEl.innerHTML = '<span class="cursor-blink" aria-hidden="true"></span>';
  dom.subtitleEl.setAttribute('aria-label', subtitleText);

  typewriterTimer = setInterval(() => {
    const cursor = dom.subtitleEl.querySelector('.cursor-blink');
    if (index < subtitleText.length) {
      dom.subtitleEl.insertBefore(document.createTextNode(subtitleText[index]), cursor);
      index++;
    } else {
      clearInterval(typewriterTimer);
      setTimeout(() => {
        if (cursor) cursor.style.animation = 'blink 1s step-end 3';
      }, 1500);
    }
  }, 65);
}

// ── Loading Messages ──
const loadingMessages = [
  'Charting course…',
  'Loading cargo…',
  'Raising sails…',
  'Checking the wind…',
  'Preparing the deck…',
];
let loadingMsgTimer = null;

function startLoadingMessages() {
  stopLoadingMessages();
  let index = 0;
  dom.loadingText.textContent = loadingMessages[0];
  dom.loadingText.style.opacity = '1';

  loadingMsgTimer = setInterval(() => {
    index = (index + 1) % loadingMessages.length;
    dom.loadingText.style.opacity = '0';
    setTimeout(() => {
      dom.loadingText.textContent = loadingMessages[index];
      dom.loadingText.style.opacity = '1';
    }, 200);
  }, 1800);
}

function stopLoadingMessages() {
  clearInterval(loadingMsgTimer);
  loadingMsgTimer = null;
}

// ── Legend Panel ──
function setupLegend() {
  const legendData = [
    { icon: '📏', stat: 'Commits', boat: 'Hull Size' },
    { icon: '⛵', stat: 'Repos', boat: 'Number of Sails' },
    { icon: '⭐', stat: 'Stars', boat: 'Deck Lanterns' },
    { icon: '👥', stat: 'Followers', boat: 'Crew Members' },
    { icon: '🚢', stat: 'Following', boat: 'Fleet Boats' },
    { icon: '📅', stat: 'Account Age', boat: 'Hull Patina' },
    { icon: '🏴', stat: 'Avatar', boat: 'Flag Texture' },
    { icon: '💻', stat: 'Top Language', boat: 'Hull Shape & Material' },
  ];

  dom.legendPanel.innerHTML = legendData
    .map(
      (item) => `
    <div class="legend-item">
      <span class="legend-icon" aria-hidden="true">${item.icon}</span>
      <span>${item.stat}</span>
      <span class="legend-arrow" aria-hidden="true">→</span>
      <span class="legend-target">${item.boat}</span>
    </div>`
    )
    .join('');

  dom.legendBtn.addEventListener('click', () => {
    const isOpen = dom.legendPanel.classList.toggle('open');
    dom.legendBtn.setAttribute('aria-expanded', String(isOpen));
    dom.legendBtn.textContent = isOpen ? 'Hide Boat Legend ▴' : 'View Boat Legend ▾';
  });
}

// ── Highlight wiring (hover + keyboard focus → boat part on every boat) ──
function bindHighlight(el) {
  const on = () => boats.forEach((b) => highlightPart(b.group, el.dataset.part));
  const off = () => boats.forEach((b) => unhighlightPart(b.group));
  el.addEventListener('mouseenter', on);
  el.addEventListener('mouseleave', off);
  el.addEventListener('focus', on);
  el.addEventListener('blur', off);
}

function formatStat(def, stats) {
  const value = stats[def.key];
  return def.suffix ? `${value}${def.suffix}` : value.toLocaleString();
}

// ── Single-profile stats ──
function renderStats(stats) {
  dom.statsGrid.innerHTML = STAT_DEFS.map((def) => {
    const value = stats[def.key];
    const isCount = !def.suffix;
    const label = def.key === 'totalCommits' && stats.commitsEstimated ? 'Commits (est.)' : def.label;
    const title =
      def.key === 'totalCommits'
        ? stats.commitsEstimated
          ? 'Estimated from repository size — the commit search API was unavailable'
          : 'Public commits authored in their own repositories (GitHub commit search)'
        : def.title || '';
    const finalText = formatStat(def, stats);
    // Start count-ups at 0 so the final value doesn't flash before animating
    const initialText = isCount && !reducedMotion ? '0' : finalText;
    return `
    <div class="stat-item" tabindex="0" data-part="${def.part}"
         aria-label="${label}: ${finalText}. Shown as ${def.boat}."
         ${title ? `title="${title}"` : ''}>
      <div class="stat-value" ${isCount ? `data-count="${value}"` : ''}>${initialText}</div>
      <div class="stat-label">${label}</div>
      <div class="stat-boat-icon" aria-hidden="true">${def.icon} ${def.partLabel}</div>
    </div>`;
  }).join('');

  dom.statsGrid.querySelectorAll('.stat-item').forEach(bindHighlight);
}

// ── Compare view ──
function renderCompare([a, b]) {
  const result = compareStats(a.stats, b.stats);

  const sailorHtml = ({ profile }, side) => `
    <div class="compare-sailor compare-sailor--${side}">
      <img class="compare-avatar" src="${escapeHtml(profile.avatar_url)}" alt="${escapeHtml(profile.login)}'s avatar" />
      <div class="compare-name">${escapeHtml(profile.name || profile.login)}</div>
      <div class="compare-login">@${escapeHtml(profile.login)}</div>
    </div>`;
  dom.compareHeader.innerHTML = `${sailorHtml(a, 'a')}<span class="compare-vs" aria-hidden="true">vs</span>${sailorHtml(b, 'b')}`;

  const rows = result.rows.map((row) => {
    const def = row.def;
    const label = def.key === 'totalCommits' && (a.stats.commitsEstimated || b.stats.commitsEstimated) ? 'Commits (est.)' : def.label;
    const aText = formatStat(def, a.stats);
    const bText = formatStat(def, b.stats);
    const winnerText = row.winner === 'tie' ? 'tie' : `@${(row.winner === 'a' ? a : b).profile.login} leads`;
    return `
    <div class="compare-row" role="row" tabindex="0" data-part="${def.part}"
         aria-label="${label}: @${escapeHtml(a.profile.login)} ${aText}, @${escapeHtml(b.profile.login)} ${bText}, ${escapeHtml(winnerText)}. Shown as ${def.boat}.">
      <span role="cell" class="compare-value compare-value--a ${row.winner === 'a' ? 'win' : ''}">${aText}</span>
      <span role="cell" class="compare-label"><span aria-hidden="true">${def.icon}</span> ${label}</span>
      <span role="cell" class="compare-value compare-value--b ${row.winner === 'b' ? 'win' : ''}">${bText}</span>
    </div>`;
  });
  rows.push(`
    <div class="compare-row compare-row--static" role="row">
      <span role="cell" class="compare-value compare-value--a">${escapeHtml(a.stats.primaryLanguage)}</span>
      <span role="cell" class="compare-label"><span aria-hidden="true">💻</span> Language</span>
      <span role="cell" class="compare-value compare-value--b">${escapeHtml(b.stats.primaryLanguage)}</span>
    </div>`);
  dom.compareTable.innerHTML = rows.join('');
  dom.compareTable.querySelectorAll('.compare-row[data-part]').forEach(bindHighlight);

  const { a: aWins, b: bWins } = result.score;
  dom.compareVerdict.textContent =
    result.leader === 'tie'
      ? `Dead even: ${aWins}–${bWins}`
      : `@${(result.leader === 'a' ? a : b).profile.login} wins ${Math.max(aWins, bWins)}–${Math.min(aWins, bWins)}`;
}

// ── Count-Up Animation ──
function animateCountUp() {
  if (reducedMotion) return;
  dom.statsGrid.querySelectorAll('.stat-value[data-count]').forEach((el) => {
    const target = parseInt(el.dataset.count, 10);
    if (!target) return;
    const counter = { n: 0 };
    gsap.to(counter, {
      n: target,
      duration: 1.2,
      ease: 'power3.out',
      onUpdate: () => { el.textContent = Math.round(counter.n).toLocaleString(); },
    });
  });
}

// ── Profile Display ──
function showSailors(loaded) {
  sailors = loaded;
  const compare = isCompare();
  dom.singleView.hidden = compare;
  dom.compareView.hidden = !compare;
  dom.profileCard.classList.toggle('profile-card--compare', compare);

  if (compare) {
    renderCompare(loaded);
    const [a, b] = loaded;
    dom.canvas.setAttribute('aria-label', `Two 3D boats: @${a.profile.login} (left) and @${b.profile.login} (right).`);
  } else {
    const [{ profile, stats }] = loaded;
    dom.profileAvatar.src = profile.avatar_url;
    dom.profileAvatar.alt = `${profile.login}'s avatar`;
    dom.profileName.textContent = profile.name || profile.login;
    dom.profileBio.textContent = profile.bio || 'No bio';
    renderStats(stats);
    dom.canvas.setAttribute(
      'aria-label',
      `3D boat for ${profile.login}: ${stats.publicRepos} repos, ${stats.totalStars} stars, ${stats.followers} followers.`
    );
  }

  dom.profileCard.style.display = '';
  dom.errorCard.style.display = 'none';
  switchScreen(AppState.PROFILE);

  gsap.fromTo(dom.profileCard, { autoAlpha: 0, y: 50 }, { autoAlpha: 1, y: 0, duration: dur(1), ease: 'power3.out' });
  gsap.fromTo(
    compare ? '.compare-row' : '.stat-item',
    { autoAlpha: 0, y: 20 },
    { autoAlpha: 1, y: 0, duration: dur(0.6), stagger: dur(0.08), ease: 'power3.out', delay: dur(0.4) }
  );
}

function showError(message) {
  dom.profileCard.style.display = 'none';
  dom.errorCard.style.display = '';
  dom.errorMessage.textContent = message;
  switchScreen(AppState.PROFILE);
  dom.tryAgainBtn.focus();
}

// ── URL state (?user=a&vs=b) ──
function getUsersFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const user = params.get('user');
  const vs = params.get('vs');
  if (!user || !isValidUsername(user)) return null;
  const rival = vs && isValidUsername(vs) && vs.toLowerCase() !== user.toLowerCase() ? vs : null;
  return { user, vs: rival };
}

function setUrlUsers(user, vs = null) {
  const url = new URL(window.location.href);
  url.searchParams.delete('user');
  url.searchParams.delete('vs');
  if (user) url.searchParams.set('user', user);
  if (user && vs) url.searchParams.set('vs', vs);
  if (url.href !== window.location.href) {
    history.pushState({ user: user || null, vs: vs || null }, '', url);
  }
}

// ── Wave wipe transition ──
function waveWipe(onCovered) {
  if (reducedMotion) {
    onCovered();
    return;
  }
  gsap.to('#wave-wipe', {
    y: '0%',
    duration: 1.2,
    ease: 'power3.inOut',
    onComplete: () => {
      onCovered();
      gsap.to('#wave-wipe', {
        y: '-120%',
        duration: 1.2,
        ease: 'power3.inOut',
        onComplete: () => gsap.set('#wave-wipe', { y: '100%' }),
      });
    },
  });
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ── Compare toggle on the landing page ──
function setCompareOpen(open) {
  dom.compareWrapper.hidden = !open;
  dom.compareToggle.setAttribute('aria-expanded', String(open));
  dom.compareToggle.textContent = open ? '✕ Just one sailor' : '⚔ Compare with another sailor';
  dom.setSailText.textContent = open ? 'Set Sail ⚔' : 'Set Sail ⛵';
  dom.compareInput.required = open;
  if (open) {
    dom.compareInput.focus();
  } else {
    dom.compareInput.value = '';
    dom.compareInput.setCustomValidity('');
  }
}

// ── Search ──
function setSearching(busy) {
  isSearching = busy;
  dom.setSailBtn.disabled = busy;
  dom.usernameInput.readOnly = busy;
  dom.compareInput.readOnly = busy;
  dom.setSailBtn.setAttribute('aria-busy', String(busy));
}

/** Fetch one sailor; on failure, prefix the error with whose it was (useful in compare mode). */
function loadSailor(username, labelErrors) {
  return fetchSailorData(username).catch((error) => {
    throw new Error(labelErrors ? `@${username}: ${error.message}` : error.message);
  });
}

/**
 * @param {string} username
 * @param {string|null} rival - second username for compare mode
 * @param {{ updateUrl?: boolean }} opts - updateUrl=false when driven by history navigation
 */
function startSearch(username, rival = null, { updateUrl = true } = {}) {
  if (isSearching) return;
  setSearching(true);
  const token = ++searchToken;

  // Start the network immediately; the transition plays while it loads
  const names = rival ? [username, rival] : [username];
  const dataPromise = Promise.all(names.map((n) => loadSailor(n, !!rival))).then(
    (data) => ({ data }),
    (error) => ({ error })
  );

  waveWipe(async () => {
    removeBoats({ animate: false });
    sailors = [];
    switchScreen(AppState.LOADING);
    const [result] = await Promise.all([dataPromise, delay(MIN_LOADING_MS)]);
    setSearching(false);
    if (token !== searchToken) return; // superseded (Back/forward pressed mid-load)

    if (result.error) {
      showError(result.error.message || 'Could not find this sailor on the seas.');
      return;
    }

    const loaded = result.data.map(({ profile, stats }) => ({ profile, stats }));
    const logins = loaded.map((s) => s.profile.login);
    if (updateUrl) setUrlUsers(logins[0], logins[1]);
    document.title = `${logins.join(' vs ')}${logins.length === 1 ? "'s boat" : ''} — GitBoat`;

    showSailors(loaded);
    spawnBoats(loaded);
    setTimeout(animateCountUp, reducedMotion ? 0 : 500);
  });
}

function validateInput(input, otherValue) {
  const value = input.value.trim();
  let message = '';
  if (value && !isValidUsername(value)) {
    message = 'GitHub usernames use letters, numbers and single hyphens (max 39 characters).';
  } else if (otherValue && value && value.toLowerCase() === otherValue.toLowerCase()) {
    message = 'Pick a different sailor to compare against.';
  }
  input.setCustomValidity(message);
  return !message;
}

function handleSearch(e) {
  e.preventDefault();
  const username = dom.usernameInput.value.trim();
  const comparing = !dom.compareWrapper.hidden;
  const rival = comparing ? dom.compareInput.value.trim() : '';
  if (!username || (comparing && !rival)) {
    (username ? dom.compareInput : dom.usernameInput).reportValidity();
    return;
  }

  if (!validateInput(dom.usernameInput)) {
    dom.usernameInput.reportValidity();
    return;
  }
  if (comparing && !validateInput(dom.compareInput, username)) {
    dom.compareInput.reportValidity();
    return;
  }
  startSearch(username, comparing ? rival : null);
}

function goToLanding({ updateUrl = true } = {}) {
  searchToken++; // cancel any in-flight search result
  removeBoats({ animate: true });
  sailors = [];
  switchScreen(AppState.LANDING);
  if (updateUrl) setUrlUsers(null);
  document.title = 'GitBoat — Your GitHub Story, Told at Sea';
  dom.usernameInput.value = '';
  dom.compareInput.value = '';
  dom.usernameInput.focus();

  gsap.fromTo('.shimmer-text', { autoAlpha: 0, y: 30 }, { autoAlpha: 1, y: 0, duration: dur(1), ease: 'power3.out' });
  gsap.fromTo('.subtitle', { autoAlpha: 0, y: 20 }, { autoAlpha: 1, y: 0, duration: dur(0.8), ease: 'power3.out', delay: dur(0.2) });
  gsap.fromTo('.search-container', { autoAlpha: 0, y: 20 }, { autoAlpha: 1, y: 0, duration: dur(0.8), ease: 'power3.out', delay: dur(0.4) });
}

function prefillForm({ user, vs }) {
  dom.usernameInput.value = user;
  setCompareOpen(!!vs);
  if (vs) dom.compareInput.value = vs;
}

function handlePopState() {
  const users = getUsersFromUrl();
  if (users) {
    prefillForm(users);
    startSearch(users.user, users.vs, { updateUrl: false });
  } else if (currentState !== AppState.LANDING) {
    goToLanding({ updateUrl: false });
  }
}

// ── Snapshot (3D scene + caption) ──
function drawSnapshotCaption(ctx, width, height) {
  if (!sailors.length) return;
  const s = height / 900; // scale relative to a 900px-tall frame
  const pad = 40 * s;
  const bandHeight = 170 * s;
  const font = (weight, size, family) =>
    `${weight} ${size * s}px ${family === 'display' ? '"Playfair Display", Georgia, serif' : '"DM Sans", system-ui, sans-serif'}`;

  const gradient = ctx.createLinearGradient(0, height - bandHeight * 1.6, 0, height);
  gradient.addColorStop(0, 'rgba(10, 14, 23, 0)');
  gradient.addColorStop(1, 'rgba(10, 14, 23, 0.85)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, height - bandHeight * 1.6, width, bandHeight * 1.6);
  ctx.textBaseline = 'alphabetic';

  if (isCompare()) {
    const [a, b] = sailors;
    const result = compareStats(a.stats, b.stats);
    // "Name A  vs  Name B"
    ctx.font = font(700, 44, 'display');
    let x = pad;
    const y = height - pad - 64 * s;
    for (const [text, color] of [
      [a.profile.name || a.profile.login, '#00d4ff'],
      ['  vs  ', '#8899aa'],
      [b.profile.name || b.profile.login, '#ffb347'],
    ]) {
      ctx.fillStyle = color;
      ctx.fillText(text, x, y);
      x += ctx.measureText(text).width;
    }
    ctx.fillStyle = '#8899aa';
    ctx.font = font(400, 22);
    ctx.fillText(`@${a.profile.login} · ${a.stats.primaryLanguage}   ⚔   @${b.profile.login} · ${b.stats.primaryLanguage}`, pad, height - pad - 30 * s);
    ctx.fillStyle = '#e8f0f2';
    ctx.font = font(500, 20);
    const { a: aw, b: bw } = result.score;
    ctx.fillText(
      result.leader === 'tie'
        ? `Dead even across the board: ${aw}–${bw}`
        : `@${(result.leader === 'a' ? a : b).profile.login} wins ${Math.max(aw, bw)}–${Math.min(aw, bw)} head-to-head`,
      pad,
      height - pad
    );
  } else {
    const [{ profile, stats: st }] = sailors;
    ctx.fillStyle = '#e8f0f2';
    ctx.font = font(700, 48, 'display');
    ctx.fillText(profile.name || profile.login, pad, height - pad - 64 * s);

    ctx.fillStyle = '#8899aa';
    ctx.font = font(400, 22);
    const lang = st.primaryLanguage !== 'Unknown' ? ` · ${st.primaryLanguage}` : '';
    ctx.fillText(`@${profile.login}${lang}`, pad, height - pad - 30 * s);

    ctx.fillStyle = '#00d4ff';
    ctx.font = font(500, 20);
    ctx.fillText(
      [
        `${st.totalCommits.toLocaleString()} commits${st.commitsEstimated ? ' (est.)' : ''}`,
        `${st.publicRepos.toLocaleString()} repos`,
        `${st.totalStars.toLocaleString()} stars`,
        `${st.followers.toLocaleString()} followers`,
        `${st.accountAge}y at sea`,
      ].join('  ·  '),
      pad,
      height - pad
    );
  }

  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(232, 240, 242, 0.6)';
  ctx.font = font(600, 24, 'display');
  ctx.fillText('GitBoat', width - pad, height - pad);
  ctx.textAlign = 'left';
}

function drawBoatLabels(ctx, width, height) {
  if (!isCompare()) return;
  const scaleX = width / dom.canvas.clientWidth;
  const scaleY = height / dom.canvas.clientHeight;
  dom.boatLabels.querySelectorAll('.boat-label').forEach((el, i) => {
    if (el.style.display === 'none') return;
    const x = parseFloat(el.dataset.x) * scaleX;
    const y = parseFloat(el.dataset.y) * scaleY;
    ctx.font = `600 ${15 * scaleY}px "DM Sans", system-ui, sans-serif`;
    const text = el.textContent;
    const w = ctx.measureText(text).width + 20 * scaleX;
    const h = 26 * scaleY;
    ctx.fillStyle = 'rgba(10, 14, 23, 0.75)';
    ctx.strokeStyle = i === 0 ? '#00d4ff' : '#ffb347';
    ctx.lineWidth = 1.5 * scaleY;
    ctx.beginPath();
    ctx.roundRect(x - w / 2, y - h, w, h, h / 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = i === 0 ? '#00d4ff' : '#ffb347';
    ctx.textAlign = 'center';
    ctx.fillText(text, x, y - h * 0.3);
    ctx.textAlign = 'left';
  });
}

function handleSnapshot() {
  const { renderer, scene, camera } = getScene();
  if (!renderer || !scene || !camera) return;

  // Render right before reading: the drawing buffer isn't preserved between frames
  renderer.render(scene, camera);
  const src = renderer.domElement;
  const out = document.createElement('canvas');
  out.width = src.width;
  out.height = src.height;
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#0a0e17';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(src, 0, 0);
  drawBoatLabels(ctx, out.width, out.height);
  drawSnapshotCaption(ctx, out.width, out.height);

  const slug = sailors.map((s) => s.profile.login.toLowerCase()).join('-vs-') || 'snapshot';
  out.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gitboat-${slug}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, 'image/png');

  const originalText = dom.snapshotBtn.textContent;
  dom.snapshotBtn.textContent = '✅ Saved!';
  dom.snapshotBtn.classList.add('active');
  setTimeout(() => {
    dom.snapshotBtn.textContent = originalText;
    dom.snapshotBtn.classList.remove('active');
  }, 2000);
}

function handleAudioToggle() {
  const { camera } = getScene();
  if (!camera) return;
  const isEnabled = toggleAudio(camera);
  dom.audioBtn.textContent = isEnabled ? '🔊 Audio: On' : '🔈 Audio: Off';
  dom.audioBtn.classList.toggle('active', isEnabled);
  dom.audioBtn.setAttribute('aria-pressed', String(isEnabled));
}

// ── Token settings ──
function refreshTokenStatus() {
  const hasToken = !!getToken();
  dom.tokenStatus.textContent = hasToken
    ? 'Token saved in this browser. Requests use your 5,000/hour limit.'
    : 'Optional. Without a token GitHub allows ~60 requests/hour per IP. No scopes needed.';
  dom.tokenClearBtn.hidden = !hasToken;
}

function setupTokenPanel() {
  refreshTokenStatus();
  dom.tokenSaveBtn.addEventListener('click', () => {
    const value = dom.tokenInput.value.trim();
    if (!value) return;
    setToken(value);
    dom.tokenInput.value = '';
    refreshTokenStatus();
  });
  dom.tokenClearBtn.addEventListener('click', () => {
    setToken('');
    refreshTokenStatus();
  });
}

// ── Floating name tags (compare mode) ──
const _labelPos = new THREE.Vector3();

function updateBoatLabels() {
  const { camera } = getScene();
  if (!camera) return;
  const w = dom.canvas.clientWidth;
  const h = dom.canvas.clientHeight;
  boats.forEach(({ group, label }) => {
    if (!label) return;
    // Anchor just above the tallest mast
    _labelPos.set(0, group.userData.dims.mastHeight * group.scale.y + 0.9, 0);
    _labelPos.applyMatrix4(group.matrixWorld);
    _labelPos.project(camera);
    const behind = _labelPos.z > 1;
    const x = (_labelPos.x * 0.5 + 0.5) * w;
    const y = (-_labelPos.y * 0.5 + 0.5) * h;
    label.style.display = behind || !group.visible ? 'none' : '';
    label.style.transform = `translate(-50%, -100%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    label.dataset.x = x;
    label.dataset.y = y;
  });
}

// ── Boat Lifecycle ──
function spawnBoats(loaded) {
  removeBoats({ animate: false });
  const { scene } = getScene();
  if (!scene) return;

  const compare = loaded.length === 2;
  const positions = compare ? COMPARE_POSITIONS : SINGLE_POSITION;

  boats = loaded.map(({ profile, stats }, i) => {
    const group = buildBoat(stats);
    group.visible = false;
    scene.add(group);

    const wake = createWake(scene);
    const callback = (elapsed) => {
      updateBoatAnimation(group, elapsed);
      if (group.visible) wake.update(group, elapsed);
    };
    onRenderUpdate(callback);

    let label = null;
    if (compare) {
      label = document.createElement('div');
      label.className = `boat-label boat-label--${SIDE_CLASSES[i]}`;
      label.textContent = `@${profile.login}`;
      dom.boatLabels.appendChild(label);
    }

    // Stagger the second boat's entrance slightly for a nicer arrival
    const start = () => playEntranceAnimation(group, { reducedMotion, target: positions[i] });
    if (i > 0 && !reducedMotion) setTimeout(start, 350);
    else start();

    return { group, wake, callback, label };
  });

  if (compare) {
    labelCallback = updateBoatLabels;
    onRenderUpdate(labelCallback);
  }
  dom.boatLabels.classList.toggle('visible', compare && currentState === AppState.PROFILE);
}

function destroyBoat({ group, wake, callback, label }) {
  const { scene } = getScene();
  offRenderUpdate(callback);
  wake.dispose();
  label?.remove();
  gsap.killTweensOf([group.position, group.scale, group.rotation, group.userData]);
  if (scene) scene.remove(group);
  disposeBoat(group);
}

function removeBoats({ animate }) {
  if (labelCallback) {
    offRenderUpdate(labelCallback);
    labelCallback = null;
  }
  dom.boatLabels.classList.remove('visible');

  const leaving = boats;
  boats = [];
  for (const boat of leaving) {
    unhighlightPart(boat.group);
    boat.label?.remove();
    boat.label = null;
    if (animate) {
      // Sail away, then free resources. The boat keeps animating until it's gone.
      playExitAnimation(boat.group, { reducedMotion, onDone: () => destroyBoat(boat) });
    } else {
      destroyBoat(boat);
    }
  }
}

// ── Initialization ──
function init() {
  dom.searchForm.addEventListener('submit', handleSearch);
  dom.usernameInput.addEventListener('input', () => dom.usernameInput.setCustomValidity(''));
  dom.compareInput.addEventListener('input', () => dom.compareInput.setCustomValidity(''));
  dom.compareToggle.addEventListener('click', () => setCompareOpen(dom.compareWrapper.hidden));
  dom.backBtn.addEventListener('click', () => goToLanding());
  dom.tryAgainBtn.addEventListener('click', () => goToLanding());
  dom.snapshotBtn.addEventListener('click', handleSnapshot);
  dom.audioBtn.addEventListener('click', handleAudioToggle);
  window.addEventListener('popstate', handlePopState);

  setupLegend();
  setupTokenPanel();

  let isNightMode = false;
  dom.themeToggleBtn.addEventListener('click', () => {
    isNightMode = !isNightMode;
    toggleNightMode(isNightMode);
    document.body.classList.toggle('night', isNightMode);
    dom.themeIconSun.style.display = isNightMode ? 'none' : '';
    dom.themeIconMoon.style.display = isNightMode ? '' : 'none';
    dom.themeToggleBtn.setAttribute('aria-pressed', String(isNightMode));
  });

  startTypewriter();
  initOceanScene(dom.canvas, { reducedMotion });
  switchScreen(AppState.LANDING);

  // Deep link: /?user=octocat sails straight to that boat; add &vs=other to compare
  const linked = getUsersFromUrl();
  if (linked) {
    prefillForm(linked);
    history.replaceState(linked, '', window.location.href);
    startSearch(linked.user, linked.vs, { updateUrl: false });
    return;
  }

  gsap.from('.shimmer-text', { autoAlpha: 0, y: 30, duration: dur(1), ease: 'power3.out', delay: dur(0.2) });
  gsap.from('.subtitle', { autoAlpha: 0, y: 20, duration: dur(0.8), ease: 'power3.out', delay: dur(0.5) });
  gsap.from('.search-container', { autoAlpha: 0, y: 20, duration: dur(0.8), ease: 'power3.out', delay: dur(0.8) });
}

init();
