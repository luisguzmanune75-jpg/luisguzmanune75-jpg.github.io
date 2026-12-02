module.exports = async function handler(req, res) {
  const origin = req.headers.origin || '';
  const allowedOrigin = process.env.SNG_SITE_ORIGIN || 'https://luisguzmanune75-jpg.github.io';
  res.setHeader('Access-Control-Allow-Origin', origin === allowedOrigin ? origin : allowedOrigin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Publish-Secret');

  if (req.method === 'OPTIONS') return res.status(204).end();

  const owner = process.env.GITHUB_OWNER || 'luisguzmanune75-jpg';
  const repo = process.env.GITHUB_REPO || 'luisguzmanune75-jpg.github.io';
  const branch = process.env.GITHUB_BRANCH || 'main';
  const path = 'data/editorial.json';
  const apiUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${path}`;
  const token = process.env.GITHUB_TOKEN;

  async function readPublications() {
    const response = await fetch(apiUrl, {
      headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(token ? { Authorization: `Bearer ${token}` } : {}) }
    });
    if (response.status === 404) return { posts: [], sha: null };
    if (!response.ok) throw new Error('GitHub read failed');
    const file = await response.json();
    const decoded = Buffer.from(file.content || '', 'base64').toString('utf8');
    let posts = [];
    try { posts = JSON.parse(decoded); } catch { posts = []; }
    return { posts: Array.isArray(posts) ? posts : [], sha: file.sha };
  }

  if (req.method === 'GET') {
    try {
      const { posts } = await readPublications();
      return res.status(200).json({ articles: posts });
    } catch (error) {
      return res.status(502).json({ message: 'Impossible de lire les publications SNG Portal.' });
    }
  }

  if (req.method !== 'POST') return res.status(405).json({ message: 'Method Not Allowed' });
  if (!process.env.SNG_PUBLISH_SECRET || req.headers['x-publish-secret'] !== process.env.SNG_PUBLISH_SECRET) {
    return res.status(401).json({ message: 'Accès refusé.' });
  }
  if (!token) return res.status(500).json({ message: 'GITHUB_TOKEN non configuré sur Vercel.' });

  const body = req.body || {};
  const title = String(body.title || '').trim().slice(0, 180);
  const description = String(body.description || '').trim().slice(0, 1200);
  const content = String(body.content || '').trim().slice(0, 12000);
  const imageUrl = String(body.imageUrl || '').trim().slice(0, 1500);
  const videoUrl = String(body.videoUrl || '').trim().slice(0, 1500);
  const affiliateUrl = String(body.affiliateUrl || '').trim().slice(0, 1500);
  const category = String(body.category || 'À la une').trim().slice(0, 40);
  if (!title || (!content && !videoUrl)) return res.status(400).json({ message: 'Ajoutez un titre et un texte ou une vidéo.' });

  for (const value of [imageUrl, videoUrl, affiliateUrl]) {
    if (value && !/^https:\/\//i.test(value)) return res.status(400).json({ message: 'Les liens doivent commencer par https://.' });
  }

  try {
    const { posts, sha } = await readPublications();
    const post = {
      id: `sng-${Date.now()}`,
      title, description, content, imageUrl, videoUrl, affiliateUrl, category,
      publishedAt: new Date().toISOString(),
      source: 'SNG PORTAL'
    };
    const updated = [post, ...posts].slice(0, 300);
    const payload = {
      message: `Publier sur SNG Portal : ${title}`,
      branch,
      content: Buffer.from(JSON.stringify(updated, null, 2) + '\n', 'utf8').toString('base64'),
      ...(sha ? { sha } : {})
    };
    const writeResponse = await fetch(apiUrl, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json', 'X-GitHub-Api-Version': '2022-11-28' },
      body: JSON.stringify(payload)
    });
    if (!writeResponse.ok) {
      const detail = await writeResponse.text();
      return res.status(502).json({ message: 'GitHub n’a pas pu enregistrer la publication.', detail: detail.slice(0, 500) });
    }
    return res.status(201).json({ message: 'Publication enregistrée sur SNG Portal.', article: post });
  } catch (error) {
    return res.status(502).json({ message: 'Erreur pendant la publication.' });
  }
};
