/* ============================================
   GitBoat — Main Application Entry
   State Machine: LANDING → LOADING → PROFILE
   ============================================ */

import './styles/main.css';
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
import { toggleAudio } from './scene/AudioEngine.js';

// ── App State ──
const AppState = {
  LANDING: 'LANDING',
  LOADING: 'LOADING',
  PROFILE: 'PROFILE',
};

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const MIN_LOADING_MS = reducedMotion ? 0 : 900; // keep the loader from flashing

let currentState = AppState.LANDING;
let currentBoat = null; // { group, wake, callback }
let currentStats = null;
let currentProfile = null;
let isSearching = false;
let searchToken = 0; // invalidates stale searches (e.g. user hit Back mid-load)

// ── DOM References ──
const screens = {
  landing: document.getElementById('landing'),
  loading: document.getElementById('loading'),
  profile: document.getElementById('profile'),
};

const dom = {
  canvas: document.getElementById('ocean-canvas'),
  searchForm: document.getElementById('search-form'),
  usernameInput: document.getElementById('username-input'),
  setSailBtn: document.getElementById('set-sail-btn'),
  subtitleEl: document.getElementById('subtitle-typewriter'),
  loadingText: document.getElementById('loading-text'),
  backBtn: document.getElementById('back-btn'),
  tryAgainBtn: document.getElementById('try-again-btn'),
  profileCard: document.getElementById('profile-card'),
  errorCard: document.getElementById('error-card'),
  errorMessage: document.getElementById('error-message'),
  profileAvatar: document.getElementById('profile-avatar'),
  profileName: document.getElementById('profile-name'),
  profileBio: document.getElementById('profile-bio'),
  statsGrid: document.getElementById('stats-grid'),
  legendBtn: document.getElementById('legend-btn'),
  legendPanel: document.getElementById('legend-panel'),
  themeToggleBtn: document.getElementById('theme-toggle-btn'),
  themeIconSun: document.getElementById('theme-icon-sun'),
  themeIconMoon: document.getElementById('theme-icon-moon'),
  snapshotBtn: document.getElementById('snapshot-btn'),
  audioBtn: document.getElementById('audio-btn'),
  tokenInput: document.getElementById('token-input'),
  tokenSaveBtn: document.getElementById('token-save-btn'),
  tokenClearBtn: document.getElementById('token-clear-btn'),
  tokenStatus: document.getElementById('token-status'),
};

const dur = (seconds) => (reducedMotion ? 0 : seconds);

// ── State Transitions ──
function switchScreen(newState) {
  Object.values(screens).forEach((screen) => screen.classList.remove('active'));
  if (newState !== AppState.LOADING) stopLoadingMessages();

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
      setCameraForProfile();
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

// ── Stats Rendering ──
function renderStats(stats) {
  const items = [
    {
      value: stats.totalCommits,
      label: stats.commitsEstimated ? 'Commits (est.)' : 'Commits',
      title: stats.commitsEstimated
        ? 'Estimated from repository size — the commit search API was unavailable'
        : 'Public commits found by GitHub commit search',
      icon: '📏 Hull',
      part: 'hull',
      boat: 'hull size',
    },
    { value: stats.publicRepos, label: 'Repos', icon: '⛵ Sails', part: 'sails', boat: 'number of sails' },
    { value: stats.totalStars, label: 'Stars', title: 'Stars on non-fork repos', icon: '⭐ Lanterns', part: 'lanterns', boat: 'deck lanterns' },
    { value: stats.followers, label: 'Followers', icon: '👥 Crew', part: 'crew', boat: 'crew members' },
    { value: stats.following, label: 'Following', icon: '🚢 Fleet', part: 'fleet', boat: 'fleet boats' },
    { value: stats.accountAge, suffix: 'y', label: 'Account Age', icon: '📅 Patina', part: 'hull', boat: 'hull patina' },
  ];

  dom.statsGrid.innerHTML = items
    .map((item) => {
      const isCount = Number.isInteger(item.value) && !item.suffix;
      const finalText = isCount ? item.value.toLocaleString() : `${item.value}${item.suffix || ''}`;
      // Start count-ups at 0 so the final value doesn't flash before animating
      const initialText = isCount && !reducedMotion ? '0' : finalText;
      return `
    <div class="stat-item" tabindex="0" data-part="${item.part}"
         aria-label="${item.label}: ${finalText}. Shown as ${item.boat}."
         ${item.title ? `title="${item.title}"` : ''}>
      <div class="stat-value" ${isCount ? `data-count="${item.value}"` : ''}>${initialText}</div>
      <div class="stat-label">${item.label}</div>
      <div class="stat-boat-icon" aria-hidden="true">${item.icon}</div>
    </div>`;
    })
    .join('');

  dom.statsGrid.querySelectorAll('.stat-item').forEach((item) => {
    const on = () => currentBoat && highlightPart(currentBoat.group, item.dataset.part);
    const off = () => currentBoat && unhighlightPart(currentBoat.group);
    item.addEventListener('mouseenter', on);
    item.addEventListener('mouseleave', off);
    item.addEventListener('focus', on);
    item.addEventListener('blur', off);
  });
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
function showProfile(profile, stats) {
  currentProfile = profile;
  currentStats = stats;

  dom.profileAvatar.src = profile.avatar_url;
  dom.profileAvatar.alt = `${profile.login}'s avatar`;
  dom.profileName.textContent = profile.name || profile.login;
  dom.profileBio.textContent = profile.bio || 'No bio';
  renderStats(stats);
  dom.profileCard.style.display = '';
  dom.errorCard.style.display = 'none';
  switchScreen(AppState.PROFILE);
  dom.canvas.setAttribute(
    'aria-label',
    `3D boat for ${profile.login}: ${stats.publicRepos} repos, ${stats.totalStars} stars, ${stats.followers} followers.`
  );

  gsap.fromTo(dom.profileCard, { autoAlpha: 0, y: 50 }, { autoAlpha: 1, y: 0, duration: dur(1), ease: 'power3.out' });
  gsap.fromTo(
    '.stat-item',
    { autoAlpha: 0, y: 20 },
    { autoAlpha: 1, y: 0, duration: dur(0.6), stagger: dur(0.1), ease: 'power3.out', delay: dur(0.4) }
  );
}

function showError(message) {
  dom.profileCard.style.display = 'none';
  dom.errorCard.style.display = '';
  dom.errorMessage.textContent = message;
  switchScreen(AppState.PROFILE);
  dom.tryAgainBtn.focus();
}

// ── URL state (?user=login) ──
function getUserFromUrl() {
  const user = new URLSearchParams(window.location.search).get('user');
  return user && isValidUsername(user) ? user : null;
}

function setUrlUser(login) {
  const url = new URL(window.location.href);
  if (login) url.searchParams.set('user', login);
  else url.searchParams.delete('user');
  if (url.href !== window.location.href) {
    history.pushState({ user: login || null }, '', url);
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

// ── Search ──
function setSearching(busy) {
  isSearching = busy;
  dom.setSailBtn.disabled = busy;
  dom.usernameInput.readOnly = busy;
  dom.setSailBtn.setAttribute('aria-busy', String(busy));
}

/**
 * @param {string} username
 * @param {{ updateUrl?: boolean }} opts - updateUrl=false when driven by history navigation
 */
function startSearch(username, { updateUrl = true } = {}) {
  if (isSearching) return;
  setSearching(true);
  const token = ++searchToken;

  // Start the network immediately; the transition plays while it loads
  const dataPromise = fetchSailorData(username).then(
    (data) => ({ data }),
    (error) => ({ error })
  );

  waveWipe(async () => {
    removeBoat({ animate: false });
    switchScreen(AppState.LOADING);
    const [result] = await Promise.all([dataPromise, delay(MIN_LOADING_MS)]);
    setSearching(false);
    if (token !== searchToken) return; // superseded (Back/forward pressed mid-load)

    if (result.error) {
      showError(result.error.message || 'Could not find this sailor on the seas.');
      return;
    }
    const { profile, stats } = result.data;
    if (updateUrl) setUrlUser(profile.login);
    document.title = `${profile.login}'s boat — GitBoat`;
    showProfile(profile, stats);
    spawnBoat(stats);
    setTimeout(animateCountUp, reducedMotion ? 0 : 500);
  });
}

function handleSearch(e) {
  e.preventDefault();
  const username = dom.usernameInput.value.trim();
  if (!username) return;

  if (!isValidUsername(username)) {
    dom.usernameInput.setCustomValidity(
      'GitHub usernames use letters, numbers and single hyphens (max 39 characters).'
    );
    dom.usernameInput.reportValidity();
    return;
  }
  startSearch(username);
}

function goToLanding({ updateUrl = true } = {}) {
  searchToken++; // cancel any in-flight search result
  removeBoat({ animate: true });
  switchScreen(AppState.LANDING);
  if (updateUrl) setUrlUser(null);
  document.title = 'GitBoat — Your GitHub Story, Told at Sea';
  dom.usernameInput.value = '';
  dom.usernameInput.focus();
  currentStats = null;
  currentProfile = null;

  gsap.fromTo('.shimmer-text', { autoAlpha: 0, y: 30 }, { autoAlpha: 1, y: 0, duration: dur(1), ease: 'power3.out' });
  gsap.fromTo('.subtitle', { autoAlpha: 0, y: 20 }, { autoAlpha: 1, y: 0, duration: dur(0.8), ease: 'power3.out', delay: dur(0.2) });
  gsap.fromTo('.search-container', { autoAlpha: 0, y: 20 }, { autoAlpha: 1, y: 0, duration: dur(0.8), ease: 'power3.out', delay: dur(0.4) });
}

function handlePopState() {
  const user = getUserFromUrl();
  if (user) {
    dom.usernameInput.value = user;
    startSearch(user, { updateUrl: false });
  } else if (currentState !== AppState.LANDING) {
    goToLanding({ updateUrl: false });
  }
}

// ── Snapshot (3D scene + caption) ──
function drawSnapshotCaption(ctx, width, height) {
  if (!currentStats || !currentProfile) return;
  const s = height / 900; // scale relative to a 900px-tall frame
  const pad = 40 * s;
  const bandHeight = 170 * s;

  const gradient = ctx.createLinearGradient(0, height - bandHeight * 1.6, 0, height);
  gradient.addColorStop(0, 'rgba(10, 14, 23, 0)');
  gradient.addColorStop(1, 'rgba(10, 14, 23, 0.85)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, height - bandHeight * 1.6, width, bandHeight * 1.6);

  const name = currentProfile.name || currentProfile.login;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#e8f0f2';
  ctx.font = `700 ${48 * s}px "Playfair Display", Georgia, serif`;
  ctx.fillText(name, pad, height - pad - 64 * s);

  ctx.fillStyle = '#8899aa';
  ctx.font = `400 ${22 * s}px "DM Sans", system-ui, sans-serif`;
  const lang = currentStats.primaryLanguage !== 'Unknown' ? ` · ${currentStats.primaryLanguage}` : '';
  ctx.fillText(`@${currentProfile.login}${lang}`, pad, height - pad - 30 * s);

  const st = currentStats;
  const line = [
    `${st.totalCommits.toLocaleString()} commits${st.commitsEstimated ? ' (est.)' : ''}`,
    `${st.publicRepos.toLocaleString()} repos`,
    `${st.totalStars.toLocaleString()} stars`,
    `${st.followers.toLocaleString()} followers`,
    `${st.accountAge}y at sea`,
  ].join('  ·  ');
  ctx.fillStyle = '#00d4ff';
  ctx.font = `500 ${20 * s}px "DM Sans", system-ui, sans-serif`;
  ctx.fillText(line, pad, height - pad);

  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(232, 240, 242, 0.6)';
  ctx.font = `600 ${24 * s}px "Playfair Display", Georgia, serif`;
  ctx.fillText('GitBoat', width - pad, height - pad);
  ctx.textAlign = 'left';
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
  drawSnapshotCaption(ctx, out.width, out.height);

  const filename = `gitboat-${(currentProfile?.login || 'snapshot').toLowerCase()}.png`;
  out.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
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

// ── Boat Lifecycle ──
function spawnBoat(stats) {
  removeBoat({ animate: false });
  const { scene } = getScene();
  if (!scene) return;

  const group = buildBoat(stats);
  group.visible = false;
  scene.add(group);

  const wake = createWake(scene);
  const callback = (elapsed) => {
    updateBoatAnimation(group, elapsed);
    if (group.visible) wake.update(group, elapsed);
  };
  onRenderUpdate(callback);

  currentBoat = { group, wake, callback };
  playEntranceAnimation(group, { reducedMotion });
}

function destroyBoat({ group, wake, callback }) {
  const { scene } = getScene();
  offRenderUpdate(callback);
  wake.dispose();
  gsap.killTweensOf([group.position, group.scale, group.rotation, group.userData]);
  if (scene) scene.remove(group);
  disposeBoat(group);
}

function removeBoat({ animate }) {
  if (!currentBoat) return;
  const boat = currentBoat;
  currentBoat = null;
  unhighlightPart(boat.group);

  if (animate) {
    // Sail away, then free resources. The boat keeps animating until it's gone.
    playExitAnimation(boat.group, { reducedMotion, onDone: () => destroyBoat(boat) });
  } else {
    destroyBoat(boat);
  }
}

// ── Initialization ──
function init() {
  dom.searchForm.addEventListener('submit', handleSearch);
  dom.usernameInput.addEventListener('input', () => dom.usernameInput.setCustomValidity(''));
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
    dom.themeIconSun.style.display = isNightMode ? 'none' : '';
    dom.themeIconMoon.style.display = isNightMode ? '' : 'none';
    dom.themeToggleBtn.setAttribute('aria-pressed', String(isNightMode));
  });

  startTypewriter();
  initOceanScene(dom.canvas, { reducedMotion });
  switchScreen(AppState.LANDING);

  // Deep link: /?user=octocat sails straight to that boat
  const linkedUser = getUserFromUrl();
  if (linkedUser) {
    dom.usernameInput.value = linkedUser;
    history.replaceState({ user: linkedUser }, '', window.location.href);
    startSearch(linkedUser, { updateUrl: false });
    return;
  }

  gsap.from('.shimmer-text', { autoAlpha: 0, y: 30, duration: dur(1), ease: 'power3.out', delay: dur(0.2) });
  gsap.from('.subtitle', { autoAlpha: 0, y: 20, duration: dur(0.8), ease: 'power3.out', delay: dur(0.5) });
  gsap.from('.search-container', { autoAlpha: 0, y: 20, duration: dur(0.8), ease: 'power3.out', delay: dur(0.8) });
}

init();
