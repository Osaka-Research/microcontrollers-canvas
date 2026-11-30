// @ts-check
'use strict';

const REPOSITORY = 'Osaka-Research/microcontrollers-canvas';

/**
 * Create a Vercel project connected to this repository. The access token is
 * used for this request only and is never logged or saved by this handler.
 * @param {any} req
 * @param {any} res
 */
module.exports = async function deployVercel(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.statusCode = 405;
    return res.end(JSON.stringify({ error: 'Use POST to start a deployment.' }));
  }

  const origin = req.headers?.origin;
  const vercelHost = process.env.VERCEL_URL;
  const requestHost = req.headers?.host;
  const allowedOrigins = new Set([
    process.env.CANVAS_ORIGIN,
    vercelHost ? `https://${vercelHost}` : '',
    requestHost ? `https://${requestHost}` : ''
  ].filter(Boolean));
  if (origin && allowedOrigins.size && !allowedOrigins.has(origin)) {
    res.statusCode = 403;
    return res.end(JSON.stringify({ error: 'This page origin is not allowed to deploy.' }));
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const token = typeof body.token === 'string' ? body.token.trim() : '';
  const name = typeof body.projectName === 'string' ? body.projectName.trim().toLowerCase() : '';
  const repo = typeof body.repository === 'string' ? body.repository.trim() : REPOSITORY;
  const teamId = typeof body.teamId === 'string' ? body.teamId.trim() : '';
  if (token.length < 20 || token.length > 500) {
    res.statusCode = 400;
    return res.end(JSON.stringify({ error: 'Enter a valid Vercel access token.' }));
  }
  if (!/^[a-z0-9](?:[a-z0-9-]{0,97}[a-z0-9])?$/.test(name) || name.includes('---')) {
    res.statusCode = 400;
    return res.end(JSON.stringify({ error: 'Project name must use lowercase letters, numbers, and single hyphens.' }));
  }
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
    res.statusCode = 400;
    return res.end(JSON.stringify({ error: 'Enter a GitHub repository as owner/repository.' }));
  }
  if (teamId && !/^team_[A-Za-z0-9]+$/.test(teamId)) {
    res.statusCode = 400;
    return res.end(JSON.stringify({ error: 'Team ID format is invalid.' }));
  }

  const supplied = Array.isArray(body.environmentVariables) ? body.environmentVariables : [];
  if (supplied.length > 30) {
    res.statusCode = 400;
    return res.end(JSON.stringify({ error: 'Add no more than 30 service keys per deployment.' }));
  }
  const seen = new Set();
  const environmentVariables = [];
  for (const entry of supplied) {
    const key = typeof entry?.key === 'string' ? entry.key.trim().toUpperCase() : '';
    const value = typeof entry?.value === 'string' ? entry.value : '';
    if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(key) || !value || value.length > 5000 || seen.has(key)) {
      res.statusCode = 400;
      return res.end(JSON.stringify({ error: 'A service environment key is invalid, empty, duplicated, or too long.' }));
    }
    if (/^(VERCEL_TOKEN|SERVER_PROVIDER_TOKEN)$/i.test(key)) {
      res.statusCode = 400;
      return res.end(JSON.stringify({ error: 'The Vercel access token must never be added as an app environment variable.' }));
    }
    seen.add(key);
    environmentVariables.push({ key, value, target: 'production', type: 'encrypted' });
  }

  const query = teamId ? `?teamId=${encodeURIComponent(teamId)}` : '';
  let repoInfo = null;
  try {
    const repoResponse = await fetch(`https://api.github.com/repos/${repo}`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'microcontrollers-canvas-deployer' },
      signal: AbortSignal.timeout(10_000)
    });
    if (repoResponse.ok) repoInfo = await repoResponse.json();
  } catch {}

  let response;
  try {
    response = await fetch(`https://api.vercel.com/v11/projects${query}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        gitRepository: { type: 'github', repo },
        installCommand: 'npm install',
        buildCommand: 'npm run build',
        outputDirectory: 'dist',
        environmentVariables
      }),
      signal: AbortSignal.timeout(25_000)
    });
  } catch {
    res.statusCode = 502;
    return res.end(JSON.stringify({ error: 'Could not reach Vercel. Check the connection and try again.' }));
  }

  let result = {};
  try { result = await response.json(); } catch {}
  if (!response.ok) {
    const code = typeof result?.error?.code === 'string' ? result.error.code : '';
    let message = typeof result?.error?.message === 'string' ? result.error.message : 'Vercel could not create the project.';
    if (code === 'project_already_exists' || response.status === 409) {
      message = 'That project name is already in use in this Vercel account. Choose a different project name.';
    } else if (/git|repository|integration/i.test(message)) {
      message = 'Vercel could not access this GitHub repository. Connect the repository to Vercel in its Git settings, then try again.';
    } else if (/token|unauthorized|forbidden|scope/i.test(message) || response.status === 401 || response.status === 403) {
      message = 'Vercel rejected the token or it lacks project creation access. Create a Vercel access token with permission to create projects.';
    }
    res.statusCode = response.status >= 400 && response.status < 500 ? response.status : 502;
    return res.end(JSON.stringify({ error: message }));
  }

  const project = result?.project || result;
  const repoId = project?.link?.repoId || project?.gitRepository?.repoId || repoInfo?.id;
  const projectId = project?.id || project?._id;
  if (!repoId || !projectId) {
    res.statusCode = 502;
    return res.end(JSON.stringify({ error: 'Vercel created the project but did not return its GitHub link details. Open the project dashboard and connect the repository to start its first deployment.' }));
  }

  let deploymentResponse;
  try {
    deploymentResponse = await fetch(`https://api.vercel.com/v13/deployments${query}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        project: projectId,
        gitSource: { type: 'github', repoId, ref: repoInfo?.default_branch || 'main' },
        target: 'production',
        projectSettings: {
          framework: null,
          installCommand: 'npm install',
          buildCommand: 'npm run build',
          outputDirectory: 'dist'
        }
      }),
      signal: AbortSignal.timeout(25_000)
    });
  } catch {
    res.statusCode = 502;
    return res.end(JSON.stringify({ error: `Vercel created ${name}, but the deployment request could not reach Vercel. Open the project dashboard to retry.` }));
  }
  let deployment = {};
  try { deployment = await deploymentResponse.json(); } catch {}
  if (!deploymentResponse.ok) {
    const message = typeof deployment?.error?.message === 'string' ? deployment.error.message : 'The Vercel project was created, but its first deployment could not be queued.';
    res.statusCode = 502;
    return res.end(JSON.stringify({ error: `Project created, but deployment failed to start: ${message}` }));
  }

  const domains = Array.isArray(project?.domains) ? project.domains : [];
  const aliases = Array.isArray(deployment?.alias) ? deployment.alias : [];
  const domain = aliases.find(value => typeof value === 'string' && value.endsWith('.vercel.app'))
    || domains.find(value => typeof value === 'string' && value.endsWith('.vercel.app'))
    || `${name}.vercel.app`;
  res.statusCode = 200;
  return res.end(JSON.stringify({
    ok: true,
    projectName: project?.name || name,
    projectId,
    url: `https://${domain}`,
    deploymentUrl: deployment?.url ? `https://${deployment.url}` : null,
    deploymentState: deployment?.readyState || 'QUEUED',
    dashboardUrl: `https://vercel.com/dashboard`
  }));
};
