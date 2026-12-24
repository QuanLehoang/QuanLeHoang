import fs from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const configPath = path.join(root, 'profile/config.json');
const outDir = path.join(root, 'profile/data');
const outFile = path.join(outDir, 'github.json');

const token = process.env.GITHUB_TOKEN?.trim();
if (!token) {
  console.log('GITHUB_TOKEN is not set; skipping GitHub GraphQL fetch.');
  process.exit(0);
}

const configRaw = await fs.readFile(configPath, 'utf8');
const config = JSON.parse(configRaw.replace(/^\uFEFF/, ''));
const login = config.profile?.username;
if (!login) {
  console.error('Missing profile.username in profile/config.json');
  process.exit(1);
}

const query = `
  query($login: String!) {
    user(login: $login) {
      login
      followers {
        totalCount
      }
      pullRequests(first: 1) {
        totalCount
      }
      issues(first: 1) {
        totalCount
      }
      repositories(first: 100, ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC) {
        totalCount
        nodes {
          name
          stargazerCount
          primaryLanguage {
            name
            color
          }
          languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
            edges {
              size
              node {
                name
                color
              }
            }
          }
        }
      }
      contributionsCollection {
        totalCommitContributions
        totalPullRequestContributions
        totalIssueContributions
        contributionCalendar {
          totalContributions
          weeks {
            contributionDays {
              date
              contributionCount
              weekday
            }
          }
        }
      }
    }
  }
`;

const response = await fetch('https://api.github.com/graphql', {
  method: 'POST',
  headers: {
    Authorization: `bearer ${token}`,
    'Content-Type': 'application/json',
    'User-Agent': 'quanlehoang-profile-cards',
  },
  body: JSON.stringify({ query, variables: { login } }),
});

const payload = await response.json();
if (!response.ok || payload.errors || !payload.data?.user) {
  const message =
    payload.errors?.[0]?.message ||
    payload.message ||
    `${response.status} ${response.statusText}`;
  console.error('GitHub GraphQL API error:', message);
  process.exit(1);
}

const user = payload.data.user;
const repos = user.repositories.nodes || [];
const stars = repos.reduce((sum, repo) => sum + (repo.stargazerCount || 0), 0);

const languageMap = new Map();
const repoLanguages = {};

for (const repo of repos) {
  if (repo.primaryLanguage) {
    repoLanguages[repo.name.toLowerCase()] = {
      name: repo.primaryLanguage.name,
      color: repo.primaryLanguage.color,
    };
  }
  for (const edge of repo.languages?.edges || []) {
    const langName = edge.node?.name;
    if (!langName) continue;
    const prev = languageMap.get(langName) || {
      name: langName,
      size: 0,
      color: edge.node.color || null,
    };
    prev.size += edge.size || 0;
    languageMap.set(langName, prev);
  }
}

const languages = [...languageMap.values()].sort((a, b) => b.size - a.size);

const output = {
  sample: false,
  fetchedAt: new Date().toISOString(),
  username: user.login,
  followers: user.followers?.totalCount ?? 0,
  repos: user.repositories?.totalCount ?? repos.length,
  stars,
  commits: user.contributionsCollection?.totalCommitContributions ?? 0,
  pullRequests: user.pullRequests?.totalCount ?? 0,
  issues: user.issues?.totalCount ?? 0,
  languages,
  repoLanguages,
  calendar: user.contributionsCollection?.contributionCalendar ?? {
    totalContributions: 0,
    weeks: [],
  },
};
await fs.mkdir(outDir, { recursive: true });
await fs.writeFile(outFile, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
console.log(`Saved GitHub data for ${user.login} to profile/data/github.json.`);
