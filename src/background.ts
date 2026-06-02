import { LeetCodeHandler, GithubHandler } from './handlers';

const leetcode = new LeetCodeHandler();
const github = new GithubHandler();
const sleep = async (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const processSubmissionSync = async (questionSlug: string) => {
  let retries = 0;
  let submission = await leetcode.getSubmission(questionSlug);
  while (!submission && retries < 3) {
    retries++;
    await sleep(retries * 1000);
    submission = await leetcode.getSubmission(questionSlug);
  }

  if (!submission) {
    console.log(`❌ Unable to fetch submission for ${questionSlug}`);
    return;
  }

  const now = new Date();
  const submissionDate = new Date(submission.timestamp * 1000);
  const diff = now.getTime() - submissionDate.getTime();
  const diffInMinutes = Math.floor(diff / 1000 / 60);

  if (diffInMinutes > 1) return;

  const isPushed = await github.submit(submission);
  if (isPushed) {
    chrome.runtime.sendMessage({ type: 'set-fire-icon' });
  } else {
    console.log(`❌ GitHub sync failed for ${questionSlug}`);
  }
};

chrome.runtime.onMessage.addListener(function (request, sender, sendResponse) {
  if (request.type === 'set-fire-icon') {
    //set icon to fire then back to normal after 2 second

    chrome.action.setIcon(
      {
        path: '../../icon-fire-96x96.gif',
      },
      () => {
        setTimeout(() => {
          chrome.action.setIcon({
            path: '../../logo96.png',
          });
        }, 5000);
      },
    );
  }
  /* Will be used if we want to get messages from content scripts to background script */
  sendResponse({ status: 'OK' });
});
chrome.cookies.get({ name: 'LEETCODE_SESSION', url: 'https://leetcode.com/' }, function (cookie) {
  if (!cookie) return;
  // Session cookies can update frequently; keep this in local storage to avoid sync write quotas.
  chrome.storage.local.set({ leetcode_session: cookie.value }, () => {
    console.log(`Leetcode Synced Successfully`);
  });
});

chrome.cookies.onChanged.addListener(function (info) {
  const { cookie } = info;
  //get LEETCODE_SESSION cookie
  if (cookie.name === 'LEETCODE_SESSION') {
    //save cookie value to local storage
    chrome.storage.local.set({ leetcode_session: cookie?.value || null }, () => {
      if (chrome.runtime.lastError) {
        console.log('❌ Failed to persist LEETCODE_SESSION', chrome.runtime.lastError.message);
        return;
      }
      console.log(`Leetcode Re-Synced Successfully`);
    });
  }
});
chrome.storage.sync.onChanged.addListener((changes) => {
  console.log(`🚀 ~ file: background.ts:68 ~ changes:`, JSON.stringify(changes, null, 2));
});

// Listen for submit request
chrome.webRequest.onCompleted.addListener(
  (details: chrome.webRequest.WebResponseCacheDetails) => {
    // Check if it's a POST request to submit the code
    if (
      details.method === 'POST' &&
      details.url.startsWith('https://leetcode.com/problems/') &&
      details.url.includes('/submit/')
    ) {
      const questionSlug = details.url.match(/\/problems\/(.*)\/submit/)?.[1] ?? null;
      if (!questionSlug) return;

      // Wait a bit for LeetCode to finish processing, then sync directly from background.
      setTimeout(() => {
        processSubmissionSync(questionSlug);
      }, 5000);
    }
  },
  {
    urls: ['https://leetcode.com/problems/*/submit/'],
    types: ['xmlhttprequest'],
  },
);
export {};
