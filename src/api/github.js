/* ============================================
   GitHub API Module
   Fetches user data and calculates boat stats
   ============================================ */

const API_ROOT = 'https://api.github.com';
const CACHE_TTL = 10 * 60 * 1000; // 10 minutes
const MAX_REPO_PAGES = 5; // 5 × 100 = up to 500 repos
const TOKEN_KEY = 'gitboat_token';

// GitHub logins: 1–39 chars, alphanumeric or single hyphens, no leading/trailing hyphen
const USERNAME_RE = /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i;

export function isValidUsername(username) {
  return typeof username === 'string' && USERNAME_RE.test(username);
}

// ── Optional personal access token (raises the rate limit from 60 to 5000 req/h) ──
export function getToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token.trim());
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* storage unavailable — ignore */
  }
}

// ── Session cache ──
function getCacheKey(type, username) {
  return `gitboat_${type}_${username.toLowerCase()}`;
}

function getFromCache(key) {
  try {
    const cached = sessionStorage.getItem(key);
    if (cached) {
      const parsed = JSON.parse(cached);
      if (Date.now() - parsed.timestamp < CACHE_TTL) {
        return parsed.data;
      }
      sessionStorage.removeItem(key);
    }
  } catch (e) {
    console.warn('Cache read error:', e);
  }
  return null;
}

function setInCache(key, data) {
  try {
    sessionStorage.setItem(key, JSON.stringify({ timestamp: Date.now(), data }));
  } catch (e) {
    console.warn('Cache write error:', e);
  }
}

async function cached(type, username, loader) {
  const key = getCacheKey(type, username);
  const hit = getFromCache(key);
  if (hit !== null) return hit;
  const data = await loader();
  setInCache(key, data);
  return data;
}

// ── Fetch helpers ──
export class GitHubError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'GitHubError';
    this.status = status;
  }
}

function rateLimitMessage(response) {
  const reset = Number(response.headers.get('x-ratelimit-reset'));
  const when = reset
    ? ` Try again after ${new Date(reset * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`
    : ' Try again later.';
  const tokenHint = getToken() ? '' : ' Adding a GitHub token raises the limit.';
  return `The API seas are too rough (rate limit exceeded).${when}${tokenHint}`;
}

async function fetchFromGitHub(path) {
  const headers = { Accept: 'application/vnd.github+json' };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  let response;
  try {
    response = await fetch(`${API_ROOT}${path}`, { headers });
  } catch {
    throw new GitHubError("Couldn't reach GitHub. Check your connection and try again.", 0);
  }

  if (!response.ok) {
    const { status } = response;
    if (status === 404) {
      throw new GitHubError('Sailor not found on these seas.', status);
    }
    if (status === 401) {
      throw new GitHubError('Your GitHub token was rejected. Update or clear it and try again.', status);
    }
    if (status === 429 || (status === 403 && response.headers.get('x-ratelimit-remaining') === '0')) {
      throw new GitHubError(rateLimitMessage(response), status);
    }
    if (status === 403) {
      throw new GitHubError('GitHub refused the request (403). Try again in a minute.', status);
    }
    throw new GitHubError(`GitHub API error (${status}${response.statusText ? ` ${response.statusText}` : ''}).`, status);
  }

  return response.json();
}

// ── Public fetchers ──
export function fetchUserProfile(username) {
  return cached('profile', username, () =>
    fetchFromGitHub(`/users/${encodeURIComponent(username)}`)
  );
}

/** All owned public repos (paginated, capped), reduced to the fields we use. */
export function fetchUserRepos(username) {
  return cached('repos', username, async () => {
    const all = [];
    for (let page = 1; page <= MAX_REPO_PAGES; page++) {
      const batch = await fetchFromGitHub(
        `/users/${encodeURIComponent(username)}/repos?type=owner&per_page=100&page=${page}`
      );
      for (const r of batch) {
        all.push({
          size: r.size || 0,
          stargazers_count: r.stargazers_count || 0,
          language: r.language || null,
          fork: !!r.fork,
        });
      }
      if (batch.length < 100) break;
    }
    return all;
  });
}

/**
 * Commit-search query: commits authored by the user in repositories they own.
 * Scoping to `user:` matters — an unscoped `author:` search counts the same commit
 * once per fork that contains it (e.g. ~488M for torvalds instead of ~32k).
 */
export function buildCommitQuery(username) {
  return `author:${username} user:${username}`;
}

/**
 * Commit count via the commit search API. Returns null when unavailable
 * (search has its own, stricter rate limit), so callers can fall back to an estimate.
 */
export async function fetchCommitCount(username) {
  try {
    return await cached('owncommits', username, async () => {
      const data = await fetchFromGitHub(
        `/search/commits?q=${encodeURIComponent(buildCommitQuery(username))}&per_page=1`
      );
      return typeof data.total_count === 'number' ? data.total_count : null;
    });
  } catch (e) {
    console.warn('Commit count unavailable, falling back to estimate:', e.message);
    return null;
  }
}

/** Fetch everything needed for a boat, in parallel. */
export async function fetchSailorData(username) {
  if (!isValidUsername(username)) {
    throw new GitHubError("That isn't a valid GitHub username.", 400);
  }
  const [profile, repos, commitCount] = await Promise.all([
    fetchUserProfile(username),
    fetchUserRepos(username),
    fetchCommitCount(username),
  ]);
  return { profile, repos, stats: calculateBoatStats(profile, repos, commitCount) };
}

// ── Stats ──
export function calculateBoatStats(profile, repos, commitCount = null, now = new Date()) {
  let totalSizeKB = 0;
  let totalStars = 0;
  const languageScores = {};

  // Forks don't represent the user's own work: exclude them from stars/language/size
  for (const repo of repos) {
    if (repo.fork) continue;
    totalSizeKB += repo.size || 0;
    totalStars += repo.stargazers_count || 0;
    if (repo.language) {
      // Weight language by repo size to find the true main language
      languageScores[repo.language] = (languageScores[repo.language] || 0) + (repo.size || 1);
    }
  }

  let primaryLanguage = 'Unknown';
  let maxScore = 0;
  for (const [lang, score] of Object.entries(languageScores)) {
    if (score > maxScore) {
      maxScore = score;
      primaryLanguage = lang;
    }
  }

  const ageInYears = (now - new Date(profile.created_at)) / (1000 * 60 * 60 * 24 * 365.25);
  const hasRealCommits = typeof commitCount === 'number';

  return {
    login: profile.login,
    totalCommits: hasRealCommits
      ? commitCount
      : Math.max(profile.public_repos, Math.floor(totalSizeKB / 50)),
    commitsEstimated: !hasRealCommits,
    publicRepos: profile.public_repos,
    totalStars,
    followers: profile.followers,
    following: profile.following,
    accountAge: Math.max(0, Math.floor(ageInYears * 10) / 10),
    avatarUrl: profile.avatar_url,
    primaryLanguage,
  };
}
