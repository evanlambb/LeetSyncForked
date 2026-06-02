import { GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, GITHUB_REDIRECT_URI } from '../constants';
import { QuestionDifficulty } from '../types/Question';
import { Submission } from '../types/Submission';

type DistributionType = {
  percentile: string;
  value: number;
};

const languagesToExtensions: Record<string, string> = {
  Python: '.py',
  Python3: '.py',
  'C++': '.cpp',
  C: '.c',
  Java: '.java',
  'C#': '.cs',
  JavaScript: '.js',
  Javascript: '.js',
  Ruby: '.rb',
  Swift: '.swift',
  Go: '.go',
  Kotlin: '.kt',
  Scala: '.scala',
  Rust: '.rs',
  PHP: '.php',
  TypeScript: '.ts',
  MySQL: '.sql',
  'MS SQL Server': '.sql',
  Oracle: '.sql',
  PostgreSQL: '.sql',
  'C++14': '.cpp',
  'C++17': '.cpp',
  'C++11': '.cpp',
  'C++98': '.cpp',
  'C++03': '.cpp',
  'C++20': '.cpp',
  'C++1z': '.cpp',
  'C++1y': '.cpp',
  'C++1x': '.cpp',
  'C++1a': '.cpp',
  CPP: '.cpp',
  Dart: '.dart',
  Elixir: '.ex',
};
interface GithubUser {
  id: number;
  avatar_url?: string | null;
  url: string;
  login: string;
  /* other user data can be added here, but not needed for now */
}
export default class GithubHandler {
  base_url: string = 'https://api.github.com';
  private client_secret: string | null = GITHUB_CLIENT_SECRET ?? '';
  private client_id: string | null = GITHUB_CLIENT_ID ?? '';
  private redirect_uri: string | null = GITHUB_REDIRECT_URI ?? '';
  private accessToken: string;
  private username: string;
  private repo: string;
  private github_leetsync_subdirectory: string;

  constructor() {
    //inject QuestionHandler dependency
    //fetch github_access_token, github_username, github_leetsync_repo from storage
    //if any of them is not present, throw an error
    this.accessToken = '';
    this.username = '';
    this.repo = '';
    this.github_leetsync_subdirectory = '';

    chrome.storage.sync.get(
      [
        'github_leetsync_token',
        'github_username',
        'github_leetsync_repo',
        'github_leetsync_subdirectory',
      ],
      (result) => {
        if (
          !result.github_leetsync_token ||
          !result.github_username ||
          !result.github_leetsync_repo
        ) {
          console.log('❌ GithubHandler: Missing Github Credentials');
        }
        this.accessToken = result['github_leetsync_token'];
        this.username = result['github_username'];
        this.repo = result['github_leetsync_repo'];
        this.github_leetsync_subdirectory = result['github_leetsync_subdirectory'];
      },
    );
  }
  async loadTokenFromStorage(): Promise<string> {
    return new Promise((resolve, reject) => {
      chrome.storage.sync.get(['github_leetsync_token'], (result) => {
        const token = result['github_leetsync_token'];
        if (!token) {
          console.log('No access token found.');
          chrome.storage.sync.clear();
          resolve('');
        }
        resolve(token);
      });
    });
  }
  async authorize(code: string): Promise<string | null> {
    const access_token = await this.fetchAccessToken(code);
    const user = await this.fetchGithubUser(access_token);
    if (!access_token || !user) return null;
    this.accessToken = access_token;
    this.username = user.login;
    return access_token;
  }
  async fetchGithubUser(token: string): Promise<GithubUser | null> {
    //validate the token
    const response = await fetch(`${this.base_url}/user`, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `token ${token}`,
      },
    }).then((response) => response.json());

    if (!response || response.message === 'Bad credentials') {
      console.error('No access token found.');
      chrome.storage.sync.clear();
      return null;
    }

    //set access token in chrome storage
    chrome.storage.sync.set({
      github_leetsync_token: token,
      github_username: response.login,
    });
    return response;
  }
  async fetchAccessToken(code: string) {
    const token = await this.loadTokenFromStorage();

    if (token) return token;

    const tokenUrl = 'https://github.com/login/oauth/access_token';
    const body = {
      code,
      client_id: this.client_id,
      redirect_uri: this.redirect_uri,
      client_secret: this.client_secret,
    };
    const response = await fetch(tokenUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
    }).then((response) => response.json());

    if (!response || response.message === 'Bad credentials') {
      console.log('No access token found.');
      chrome.storage.sync.clear();
      return;
    }

    chrome.storage.sync.set({ github_leetsync_token: response.access_token }, () => {
      console.log('Saved github access token.');
    });
    return response.access_token;
  }
  async checkIfRepoExists(repo_name: string): Promise<boolean> {
    const trimmedRepoName = repo_name.replace('.git', '').trim();
    if (!trimmedRepoName) return false;
    //check if repo exists in github user's account
    const result = await fetch(`${this.base_url}/repos/${trimmedRepoName}`, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `token ${await this.loadTokenFromStorage()}`,
      },
    })
      .then((x) => x.json())
      .catch((e) => console.error(e));
    if (result.message === 'Not Found' || result.message === 'Bad credentials') {
      return false;
    }
    return true;
  }
  public getProblemExtension(lang: string) {
    return languagesToExtensions[lang];
  }

  /* Submissions Methods */
  private getAuthHeaders(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/vnd.github+json',
    };
  }

  private async fetchGithubJson(url: string, init?: RequestInit, context?: string): Promise<any> {
    try {
      const response = await fetch(url, init);
      const payload = await response.json().catch(() => null);

      if (!response.ok) {
        console.log(
          `❌ GitHub API error (${context ?? 'request'}) status=${response.status} url=${url}`,
          payload,
        );
      }

      return payload;
    } catch (error) {
      console.log(`❌ GitHub request failed (${context ?? 'request'})`, error);
      return null;
    }
  }

  private async getDefaultBranch(): Promise<string> {
    const repo = await this.fetchGithubJson(
      `${this.base_url}/repos/${this.username}/${this.repo}`,
      { headers: this.getAuthHeaders() },
      'getDefaultBranch',
    );

    return repo?.default_branch ?? 'main';
  }

  async commitFiles(
    files: { path: string; content: string }[],
    commitMessage: string,
  ): Promise<boolean> {
    if (!files.length) return false;

    const branch = await this.getDefaultBranch();
    const refUrl = `${this.base_url}/repos/${this.username}/${this.repo}/git/refs/heads/${branch}`;
    const ref = await this.fetchGithubJson(
      refUrl,
      { headers: this.getAuthHeaders() },
      'resolveBranchRef',
    );

    if (!ref?.object?.sha) {
      console.log('❌ Failed to resolve branch ref for commit');
      return false;
    }

    const latestCommitSha = ref.object.sha as string;
    const commit = await this.fetchGithubJson(
      `${this.base_url}/repos/${this.username}/${this.repo}/git/commits/${latestCommitSha}`,
      { headers: this.getAuthHeaders() },
      'getLatestCommit',
    );

    if (!commit?.tree?.sha) {
      console.log('❌ Failed to resolve base tree for commit');
      return false;
    }

    const tree = await this.fetchGithubJson(
      `${this.base_url}/repos/${this.username}/${this.repo}/git/trees`,
      {
        method: 'POST',
        headers: this.getAuthHeaders(),
        body: JSON.stringify({
          base_tree: commit.tree.sha,
          tree: files.map((file) => ({
            path: file.path,
            mode: '100644',
            type: 'blob',
            content: file.content,
          })),
        }),
      },
      'createTree',
    );

    if (!tree?.sha) {
      console.log('❌ Failed to create tree for commit');
      return false;
    }

    const newCommit = await this.fetchGithubJson(
      `${this.base_url}/repos/${this.username}/${this.repo}/git/commits`,
      {
        method: 'POST',
        headers: this.getAuthHeaders(),
        body: JSON.stringify({
          message: commitMessage,
          tree: tree.sha,
          parents: [latestCommitSha],
        }),
      },
      'createCommit',
    );

    if (!newCommit?.sha) {
      console.log('❌ Failed to create commit');
      return false;
    }

    try {
      const refUpdateResp = await fetch(refUrl, {
        method: 'PATCH',
        headers: this.getAuthHeaders(),
        body: JSON.stringify({ sha: newCommit.sha, force: false }),
      });

      if (!refUpdateResp.ok) {
        const payload = await refUpdateResp.json().catch(() => null);
        console.log('❌ Failed to update branch ref for commit', payload);
        return false;
      }
    } catch (err) {
      console.log(err);
      return false;
    }

    console.log(`✅ Pushed LeetCode submission to ${this.username}/${this.repo} on ${branch}`);
    return true;
  }
  getDifficultyColor(difficulty: QuestionDifficulty) {
    switch (difficulty) {
      case 'Easy':
        return 'brightgreen';
      case 'Medium':
        return 'orange';
      case 'Hard':
        return 'red';
    }
  }
  createDifficultyBadge(difficulty: QuestionDifficulty) {
    return `<img src='https://img.shields.io/badge/Difficulty-${difficulty}-${this.getDifficultyColor(
      difficulty,
    )}' alt='Difficulty: ${difficulty}' />`;
  }
  buildReadmeContent(
    content: string,
    problemSlug: string,
    questionTitle: string,
    difficulty: QuestionDifficulty,
  ) {
    return `<h2><a href="https://leetcode.com/problems/${problemSlug}">${questionTitle}</a></h2> ${this.createDifficultyBadge(
      difficulty,
    )}<hr>${content}`;
  }

  buildNotesContent(notes: string, questionTitle: string) {
    return `<h2>${questionTitle} Notes</h2><hr>${notes}`;
  }

  buildCommitMessage(stats: {
    memoryDisplay: string;
    memoryPercentile: number;
    runtimeDisplay: string;
    runtimePercentile: number;
  }) {
    return `Time: ${stats.runtimeDisplay} (${stats.runtimePercentile.toFixed(2)}%) | Memory: ${
      stats.memoryDisplay
    } (${stats.memoryPercentile.toFixed(2)}%) - LeetSync`;
  }

  async submit(
    submission: Submission, //todo: define the submission type
  ): Promise<boolean> {
    if (!this.accessToken || !this.username || !this.repo) return false;
    const {
      code,
      memoryDisplay,
      memoryPercentile,
      runtimePercentile,
      runtimeDisplay,
      lang,
      statusCode,
      question,
      notes,
    } = submission;

    if (statusCode !== 10) {
      //failed submission
      console.log('❌ Failed Attempt');
      return false;
    }
    //create a path for the files to be uploaded
    let basePath = `${question.questionFrontendId ?? question.questionId ?? 'unknown'}-${question.titleSlug}`;

    if (this.github_leetsync_subdirectory) {
      basePath = `${this.github_leetsync_subdirectory}/${basePath}`;
    }

    const { title, titleSlug, content, difficulty, questionId } = question;

    const langExtension = this.getProblemExtension(lang.verboseName);

    if (!langExtension) {
      console.log('❌ Language not supported');
      return false;
    }
    const files: { path: string; content: string }[] = [
      {
        path: `${basePath}/README.md`,
        content: this.buildReadmeContent(content, titleSlug, title, difficulty),
      },
      {
        path: `${basePath}/${titleSlug}${langExtension}`,
        content: code,
      },
    ];

    if (notes && notes?.length) {
      files.push({
        path: `${basePath}/Notes.md`,
        content: this.buildNotesContent(notes, title),
      });
    }

    const didCommit = await this.commitFiles(
      files,
      this.buildCommitMessage({
        memoryDisplay,
        memoryPercentile,
        runtimeDisplay,
        runtimePercentile,
      }),
    );

    if (!didCommit) {
      console.log('❌ Failed to commit files to GitHub');
      return false;
    }

    const todayTimestamp = Date.now();

    chrome.storage.sync.set({
      lastSolved: { slug: titleSlug, timestamp: todayTimestamp },
    });

    //update the problems solved
    const { problemsSolved } = (await chrome.storage.sync.get('problemsSolved')) ?? {
      problemsSolved: [],
    }; //{slug: {...info}}

    chrome.storage.sync.set({
      problemsSolved: {
        ...problemsSolved,
        [titleSlug]: {
          question: {
            difficulty,
            questionId,
          },
          timestamp: todayTimestamp,
        },
      },
    });
    //create a new solution file with the code inside the folder
    return true;
  }
}
