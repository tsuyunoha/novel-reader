// 讀寫 GitHub 私人倉庫裡的檔案。檔案用內容的 SHA-1 辨認，和 git 相同
import { HttpError, NetworkError, UserError } from "./errors.js";

const API = "https://api.github.com";
const TIMEOUT = 30_000;
const UPLOAD_TIMEOUT = 180_000; // 手機網路上傳很慢
const CHUNK = 1_000_000; // 一次送出的字數上限
const BATCH = 40; // 一次下載幾個檔案

const encoder = new TextEncoder();

// content 是文字或 Uint8Array
export async function blobId(content) {
  const body = typeof content === "string" ? encoder.encode(content) : content;
  const head = encoder.encode(`blob ${body.length}\0`);
  const bytes = new Uint8Array(head.length + body.length);
  bytes.set(head);
  bytes.set(body, head.length);
  return [...new Uint8Array(await crypto.subtle.digest("SHA-1", bytes))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

// connection 是 {token, repo: "帳號/專案"}
async function call({ token }, path, { method = "GET", body, isRaw = false, isBinary = false, accept = "application/vnd.github+json", timeout } = {}) {
  let response;
  try {
    response = await fetch(API + path, {
      method,
      cache: "no-store",
      signal: AbortSignal.timeout(timeout ?? (body && JSON.stringify(body).length > 100_000 ? UPLOAD_TIMEOUT : TIMEOUT)),
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: isRaw || isBinary ? "application/vnd.github.raw+json" : accept,
        ...(body && { "Content-Type": "application/json" }),
      },
      body: body && JSON.stringify(body),
    });
    if (response.ok && isBinary) return new Uint8Array(await response.arrayBuffer());
    if (response.ok) return isRaw ? await response.text() : await response.json();
  } catch (error) {
    throw new NetworkError(error.message, error.name === "TimeoutError");
  }
  return fail(response.status, (name) => response.headers.get(name), await response.json().catch(() => ({})));
}

function fail(status, header, body) {
  if (status === 401) throw new UserError("GitHub 鑰匙不對或已經失效，請重新產生一組再連接。");
  if (status === 429 || header("x-ratelimit-remaining") === "0" || (status === 403 && header("retry-after") !== null)) throw new UserError("GitHub 暫時限制連線次數，晚一點會自動再同步。");
  if (status === 403) throw new UserError("GitHub 鑰匙沒有寫入的權限，請用這一頁的連結重新產生一組。");
  throw new HttpError(status, body);
}

const isStatus = (error, ...codes) => error instanceof HttpError && codes.includes(error.status);

// 確認鑰匙可以使用這個帳號的私人倉庫
export async function connect(token, name) {
  const { login } = await call({ token }, "/user");
  let repo;
  try {
    repo = await call({ token }, `/repos/${login}/${name}`);
  } catch (error) {
    if (isStatus(error, 404)) throw new UserError(`找不到私人倉庫 ${name}。請確認已經建立，而且產生鑰匙時有選它。`);
    throw error;
  }
  if (!repo.private) throw new UserError(`倉庫 ${name} 是公開的，任何人都看得到。請先在 GitHub 改成私人的再連接。`);
  return { token, repo: repo.full_name, id: repo.id, branch: repo.default_branch };
}

// 最新的提交。剛建立的專案是空的，要先放一個檔案
export async function readHead(connection) {
  const { repo, branch } = connection;
  try {
    return (await call(connection, `/repos/${repo}/git/ref/heads/${branch}`)).object.sha;
  } catch (error) {
    if (isStatus(error, 404) && !(await call(connection, `/repos/${repo}/branches`)).length || isStatus(error, 409)) {
      const content = btoa(String.fromCharCode(...encoder.encode("# 小說書庫\n\n輕小說閱讀器的同步資料，請不要改成公開。\n")));
      return (await call(connection, `/repos/${repo}/contents/README.md`, { method: "PUT", body: { message: "建立書庫", content } })).commit.sha;
    }
    if (isStatus(error, 404)) throw new UserError("找不到同步用的 GitHub 倉庫，請重新連接。");
    throw error;
  }
}

export async function hasCommit(connection, commit) {
  try {
    await call(connection, `/repos/${connection.repo}/git/commits/${commit}`);
    return true;
  } catch (error) {
    if (isStatus(error, 404, 409, 422)) return false;
    throw error;
  }
}

const sizes = new Map(); // 內容的 SHA-1 → 大小（位元組），列出全部檔案時記下來
export const sizeOf = (id) => sizes.get(id);

// 全部檔案：路徑 → 內容的 SHA-1
export async function readTree(connection, commit) {
  const { tree, truncated } = await call(connection, `/repos/${connection.repo}/git/trees/${commit}?recursive=1`);
  if (truncated) throw new UserError("書庫的檔案太多，GitHub 沒有辦法一次列出。");
  for (const { sha, size } of tree) if (size !== undefined) sizes.set(sha, size);
  return new Map(tree.filter(({ type }) => type === "blob").map(({ path, sha }) => [path, sha]));
}

// 下載內容，回傳 SHA-1 → 文字。每下載一批就呼叫 onRead(已經下載幾個)
export async function readBlobs(connection, ids, onRead = () => {}) {
  const [owner, name] = connection.repo.split("/");
  const texts = new Map();
  for (let at = 0; at < ids.length; at += BATCH) {
    const batch = ids.slice(at, at + BATCH);
    const fields = batch.map((id, i) => `f${i}: object(oid: "${id}") { ... on Blob { text } }`).join("\n");
    const query = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${fields} } }`;
    const { data } = await call(connection, "/graphql", { method: "POST", body: { query, variables: { owner, name } } });
    await Promise.all(batch.map(async (id, i) => {
      let text = data?.repository?.[`f${i}`]?.text ?? "";
      // 很長的檔案會被截斷，這時單獨下載
      if (await blobId(text) !== id) text = await call(connection, `/repos/${connection.repo}/git/blobs/${id}`, { isRaw: true });
      texts.set(id, text);
    }));
    onRead(texts.size);
  }
  return texts;
}

// 提交修改。changes 是 [路徑, 文字]，刪除時文字是 null。同時有別的裝置提交時回傳 null，要重新比對
export async function commit(connection, parent, changes, message) {
  const { repo } = connection;
  let tree = (await call(connection, `/repos/${repo}/git/commits/${parent}`)).tree.sha;
  for (let at = 0; at < changes.length;) {
    const entries = [];
    for (let size = 0; at < changes.length && (!entries.length || size + (changes[at][1]?.length ?? 0) <= CHUNK); at += 1) {
      const [path, text] = changes[at];
      size += (text?.length ?? 0) + 200;
      entries.push({ path, mode: "100644", type: "blob", ...(text === null ? { sha: null } : { content: text.toWellFormed() }) });
    }
    tree = (await call(connection, `/repos/${repo}/git/trees`, { method: "POST", body: { base_tree: tree, tree: entries } })).sha;
  }
  return publish(connection, parent, tree, message);
}

// 用整理好的 tree 提交。同時有別的裝置提交時回傳 null
async function publish(connection, parent, tree, message) {
  const { repo, branch } = connection;
  const { sha } = await call(connection, `/repos/${repo}/git/commits`, { method: "POST", body: { message, tree, parents: [parent] } });
  try {
    await call(connection, `/repos/${repo}/git/refs/heads/${branch}`, { method: "PATCH", body: { sha } });
  } catch (error) {
    if (isStatus(error, 409, 422)) return null;
    throw error;
  }
  return sha;
}

// 圖片

export const readBytes = (connection, id) => call(connection, `/repos/${connection.repo}/git/blobs/${id}`, { isBinary: true });

function toBase64(bytes) {
  let text = "";
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}

// 一次請求就提交很多張圖片。GitHub 限制每小時能建立幾個檔案，一張一張傳很快就會被擋。
// 同時有別的裝置提交時回傳 null，這個方法不能用時回傳 undefined
async function commitTogether(connection, parent, added, removed, message) {
  const { errors, data } = await call(connection, "/graphql", {
    method: "POST",
    body: {
      query: "mutation($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { oid } } }",
      variables: { input: {
        branch: { repositoryNameWithOwner: connection.repo, branchName: connection.branch },
        expectedHeadOid: parent,
        message: { headline: message },
        fileChanges: { additions: added.map(([path, bytes]) => ({ path, contents: toBase64(bytes) })), deletions: removed.map((path) => ({ path })) },
      } },
    },
  });
  if (errors?.some(({ type }) => type === "STALE_DATA")) return null;
  return data?.createCommitOnBranch?.commit?.oid;
}

// 提交圖片。added 是 [路徑, 內容]，removed 是要刪除的路徑
export async function commitBytes(connection, parent, added, removed, message) {
  try {
    const sha = await commitTogether(connection, parent, added, removed, message);
    if (sha !== undefined) return sha;
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
  }
  const { repo } = connection;
  const entries = removed.map((path) => ({ path, mode: "100644", type: "blob", sha: null }));
  for (const [path, bytes] of added) {
    const { sha } = await call(connection, `/repos/${repo}/git/blobs`, { method: "POST", body: { content: toBase64(bytes), encoding: "base64" } });
    entries.push({ path, mode: "100644", type: "blob", sha });
  }
  const base = (await call(connection, `/repos/${repo}/git/commits/${parent}`)).tree.sha;
  const tree = (await call(connection, `/repos/${repo}/git/trees`, { method: "POST", body: { base_tree: base, tree: entries } })).sha;
  return publish(connection, parent, tree, message);
}

// 用 QR 碼分享的檔案

const SHARED_BRANCH = "share"; // 和書庫分開。每次都換掉前一次的，不會越存越多
const SHARED_TIMEOUT = 600_000;

// 回傳內容的 SHA-1。fetch 不會告訴我們上傳了多少，所以用 XMLHttpRequest。onProgress(這一段完成的比例) 是 0 到 1
export function putBlob({ token, repo }, bytes, onProgress) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", `${API}/repos/${repo}/git/blobs`);
    request.timeout = SHARED_TIMEOUT;
    request.setRequestHeader("Authorization", `Bearer ${token}`);
    request.setRequestHeader("Accept", "application/vnd.github+json");
    request.setRequestHeader("Content-Type", "application/json");
    request.upload.onprogress = ({ loaded, total }) => { if (total) onProgress(loaded / total); };
    request.onerror = () => reject(new NetworkError("upload failed"));
    request.ontimeout = () => reject(new NetworkError("upload timeout", true));
    request.onload = () => {
      try {
        const body = JSON.parse(request.responseText || "{}");
        if (request.status === 201) resolve(body.sha);
        else fail(request.status, (name) => request.getResponseHeader(name), body);
      } catch (error) {
        reject(error instanceof SyntaxError ? new HttpError(request.status, {}) : error);
      }
    };
    request.send(JSON.stringify({ content: toBase64(bytes), encoding: "base64" }));
  });
}

// files 是 [檔名, SHA-1]
export async function putShared(connection, files) {
  const { repo } = connection;
  const { sha: tree } = await call(connection, `/repos/${repo}/git/trees`, { method: "POST", body: { tree: files.map(([path, sha]) => ({ path, mode: "100644", type: "blob", sha })) } });
  const { sha } = await call(connection, `/repos/${repo}/git/commits`, { method: "POST", body: { message: "用 QR 碼分享", tree, parents: [] } });
  try {
    await call(connection, `/repos/${repo}/git/refs/heads/${SHARED_BRANCH}`, { method: "PATCH", body: { sha, force: true } });
  } catch (error) {
    if (!isStatus(error, 404, 422)) throw error;
    await call(connection, `/repos/${repo}/git/refs`, { method: "POST", body: { ref: `refs/heads/${SHARED_BRANCH}`, sha } });
  }
  return sha;
}

// 不用鑰匙就能下載的網址，GitHub 過幾分鐘就會讓它失效
export const sharedUrl = async (connection, commit, name) => (await call(connection, `/repos/${connection.repo}/contents/${name}?ref=${commit}`, { accept: "application/vnd.github.object+json" })).download_url;
