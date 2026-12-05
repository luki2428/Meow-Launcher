// Fills in the newest stable and beta versions from the public GitHub API.
// Without JavaScript or when the API is unavailable the button still points at the latest stable installer.
'use strict'

const REPO = 'luki2428/Meow-Launcher'
const DOWNLOADS = `https://github.com/${REPO}/releases/download/`
const RELEASES = `https://github.com/${REPO}/releases`

const byId = (id) => document.getElementById(id)

function installer(release) {
  const asset = release.assets.find((item) => /^meowlauncher-.+-setup\.exe$/i.test(item.name))
  // Only links into this repository's releases ever end up in the page.
  return asset && asset.browser_download_url.startsWith(DOWNLOADS) ? asset : null
}

function details(release, asset) {
  const version = release.tag_name.replace(/^v/, '')
  const megabytes = Math.round(asset.size / 1024 / 1024)
  const date = new Date(release.published_at).toLocaleDateString('pl-PL', {
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  })
  return `v${version} · ${megabytes} MB · ${date}`
}

async function load() {
  const response = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=30`, {
    headers: { Accept: 'application/vnd.github+json' }
  })
  if (!response.ok) throw new Error(`GitHub API: ${response.status}`)
  const releases = (await response.json()).filter((release) => !release.draft)
  const stable = releases.find((release) => !release.prerelease && installer(release))
  const beta = releases.find((release) => release.prerelease && installer(release))

  if (stable) {
    const asset = installer(stable)
    byId('download').href = asset.browser_download_url
    byId('download-meta').textContent = details(stable, asset)
  } else {
    byId('download').href = RELEASES
    byId('download-meta').textContent = 'Pierwsze wydanie już wkrótce'
  }

  // A beta is worth showing only while it is newer than the stable release.
  if (beta && (!stable || new Date(beta.published_at) > new Date(stable.published_at))) {
    const asset = installer(beta)
    const link = byId('beta')
    link.href = asset.browser_download_url
    link.hidden = false
    byId('beta-meta').textContent = details(beta, asset)
    byId('beta-link').href = beta.html_url.startsWith(RELEASES) ? beta.html_url : RELEASES
    byId('beta-link').textContent = `Co nowego w v${beta.tag_name.replace(/^v/, '')}`
  }
}

load().catch(() => {
  byId('status').textContent =
    'Nie udało się sprawdzić numeru wersji — przycisk i tak pobierze najnowszą wersję stabilną.'
})
