import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

/**
 * 订阅输出的金样。
 *
 * server/proxySubBench.fixture.ts 的小档账号（自建 / 粘来 / 落地池 / 分享来的节点，转发组、前置代理、
 * 停用 / 隐藏 / 只放 TCP 的转发，四条作用域和模板各不相同的令牌）按「9 种格式 × 典型客户端 ×
 * 节点订阅 / 规则订阅」和「只靠 UA 识别格式」各拉一遍。每一份的字节数、sha256、Content-Type、
 * ETag 都得和下面一样；带 gzip 再拉一次，解压后也必须一模一样。再开着缓存把整张表拉几遍
 * （命中缓存、不压 / gzip / br / deflate）：发出去的解开以后、ETag、Content-Type 都得和冷的一样。
 *
 * 这些值是在给订阅生成做性能优化**之前**记下的：优化只许让它更快，不许改输出的任何一个字节。
 * 真要改订阅内容（新功能、修渲染）时，跑
 *   FORWARDX_TEST_DB=/tmp/golden.db node --import tsx server/proxySubBench.fixture.ts golden
 * 把新值贴回来，并在提交说明里写清楚哪几份为什么变了。
 */
const GOLDEN: Record<string, string> = {
  "default/base64/nodes": "17232 fa33a2ebca5a00cb52cf907b text/plain 4350-Jwq6yn5I+Dmi3iQgNs+shRgw/sA",
  "default/base64/rules": "17232 fa33a2ebca5a00cb52cf907b text/plain 4350-Jwq6yn5I+Dmi3iQgNs+shRgw/sA",
  "default/clash/nodes": "21125 bb9caeba7a9513bacfdafc68 text/yaml 5285-hhfD61HADpUjxNPPYG9o+pRVJBU",
  "default/clash/rules": "39632 8cf01a7ca126c10a0cb0823a text/yaml 9ad0-nkIfGPQAT9gXlAj3FxaDGA5Dy0Y",
  "default/singbox/nodes": "28889 09f1fdb44d8c8f041b862f93 application/json 70d9-99IXzZKgXjIQZW6E2xBWQjlXT78",
  "default/singbox/rules": "52227 d63ee97b5646685d20978ad9 application/json cc03-KJIUkBMseshH+ow/JQtNsp8IjNc",
  "default/v2rayjson/nodes": "114129 2a4abe625f90d6ce5fd98bc3 application/json 1bdd1-TkIf284ehfm1sSDhYGo3SczAr2U",
  "default/v2rayjson/rules": "281766 326f0a4715ef8e10e1eb1343 application/json 44ca6-+yBaazW2aQUHT9958056BrFiVHg",
  "default/loon/nodes": "11326 fd80bd32d445a13b27daaedc text/plain 2c3e-CsX59+cYtxFEMTRpV7mF+g+MbxU",
  "default/loon/rules": "32581 bb16f1b6405438e3af7370fc text/plain 7f45-Hbg7kITBLYzyfTKikUAAj6JE8q4",
  "default/surge/nodes": "6398 152bab94443ca3de44a64e92 text/plain 18fe-1f0bDtOPZsHgFnxGHy5Us+jqaRE",
  "default/surge/rules": "18164 67455a96aa1ffbea09580f9b text/plain 46f4-R/W7qXV3mSJ4cnk7Teo/viXt9MI",
  "default/quantumultx/nodes": "8698 5e848d15f36b8a77e9de65ca text/plain 21fa-81P2wJsh0P23iiwuhkBBrou7LS4",
  "default/quantumultx/rules": "25780 1c34ff3b829d99d937c62e9e text/plain 64b4-fHWy2LjXyYYs8iOrqeZ7xuskpMM",
  "default/shadowrocket/nodes": "17956 d1a3917acf5b173f489c9af0 text/plain 4624-Yl0gNV7ho56RaMXaasJkdWKvRfw",
  "default/shadowrocket/rules": "24179 1eb28d5556e28f25ab0f6894 text/plain 5e73-p8RmEj31Y9nYXNUHMbUC2Yc87Os",
  "scoped/base64/nodes": "8900 0ccae507ef9da056380c6886 text/plain 22c4-wA6Rf/iYSiW/iuUpUzy2imntkvA",
  "scoped/base64/rules": "8900 0ccae507ef9da056380c6886 text/plain 22c4-wA6Rf/iYSiW/iuUpUzy2imntkvA",
  "scoped/clash/nodes": "11328 ce0f7f9182da1eea684c5b01 text/yaml 2c40-+KVFJ8ZP/2TR3XD59ZuyzAPSu9A",
  "scoped/clash/rules": "37555 1566c60191e8b067ea77d753 text/yaml 92b3-mNIc3uvrfWV41caSi70fzKvyLt8",
  "scoped/singbox/nodes": "15032 047ba330af04f8bd89e331e0 application/json 3ab8-rDTfCdojljXGoz1qv49WaNdIorc",
  "scoped/singbox/rules": "47064 3763f557afb755b67ae9a48f application/json b7d8-VWqfU9w7H3qU8JTgV5cakpCYDRc",
  "scoped/v2rayjson/nodes": "48692 4e0d8467c7f4ee182d27ba38 application/json be34-Q06Ws/FGaqJQ4YBSBJRrrzHrilU",
  "scoped/v2rayjson/rules": "154244 a0d73e94ec9a83966239cce4 application/json 25a84-U4RCOJDnr5S0DDp37HNUfzrsN4E",
  "scoped/loon/nodes": "5393 95328f3d619d6ffd2f840dd2 text/plain 1511-dFVOJJ5rE/TKzpPo0aYEvfXM6JY",
  "scoped/loon/rules": "30436 011616cec06c9965535990c5 text/plain 76e4-Bsal7UXwJQaD3kFUB3pVjvY+wmw",
  "scoped/surge/nodes": "2637 e1521cdc8cde157ea7f815de text/plain a4d-psX71dTN4I+ex+oEXQ31xetmKFA",
  "scoped/surge/rules": "14699 b8bab59de5b3f3b2e3405cb1 text/plain 396b-WQV/baZAbWtFimqxmkKUkSDBK7I",
  "scoped/quantumultx/nodes": "3355 c21515ade74fb27fe9a452bd text/plain d1b-EK0boCgnk0kU9wGoTJskAhoCofY",
  "scoped/quantumultx/rules": "21759 cfaf50b9061e2228bf51aa7e text/plain 54ff-Xmw2TW+agFdkFDZvizRoc4Ljn4U",
  "scoped/shadowrocket/nodes": "8900 0ccae507ef9da056380c6886 text/plain 22c4-wA6Rf/iYSiW/iuUpUzy2imntkvA",
  "scoped/shadowrocket/rules": "27473 d23d0487298804adb613184b text/plain 6b51-MmYFC3khD1vO7/S0oAh77Pd+VNc",
  "templated/base64/nodes": "19264 c426bed0850aceb42d3ea862 text/plain 4b40-NFY0A5LfLE3GXFues1698dfTIls",
  "templated/base64/rules": "19264 c426bed0850aceb42d3ea862 text/plain 4b40-NFY0A5LfLE3GXFues1698dfTIls",
  "templated/clash/nodes": "24976 63ab342abaa6b3dc4c4ac5e8 text/yaml 6190-VX8+q1wnWMqPLA//GLIk21BpnQg",
  "templated/clash/rules": "46985 cbd4ccd42a4ae655b8dd3632 text/yaml b789-Qc3+7XC6gKaMYZVbouz+QRQjkoY",
  "templated/singbox/nodes": "31233 4a400b62eeb922c83d9ce706 application/json 7a01-agbBnav0A1nXRVVNBcFL+vOSu+w",
  "templated/singbox/rules": "58457 aee9abcd26f00205b19aca76 application/json e459-F6iUahTMwtzVaAmq7ImzOeJ7xlE",
  "templated/v2rayjson/nodes": "114615 fb16bb920a5dd425ef1dc603 application/json 1bfb7-kVUziWiWsnoreWZzF4mXeep3Tqg",
  "templated/v2rayjson/rules": "299124 e9e9996a61b880384d1f946a application/json 49074-15g/v8x0ngLxxqGhxHXO8eM4TyQ",
  "templated/loon/nodes": "11833 401f0027c30c1bbc79c8bd64 text/plain 2e39-6CJpN0bXysxalG1evUWOJ4vwTF8",
  "templated/loon/rules": "38005 105e7dcab2e2c9c733133bcf text/plain 9475-noGZHg8XvWCGuaps/ph2EWS5B8A",
  "templated/surge/nodes": "6935 fff9556ec8bc07a509b6cc80 text/plain 1b17-I79PHtc9KFcBxj/rpB7Hge+wtNw",
  "templated/surge/rules": "21267 0ef8c8ee1510304a537f6ca3 text/plain 5313-xOcfTe0gBVrJ2mUV/SN4dR6yrSY",
  "templated/quantumultx/nodes": "9274 4667f95fc106e017b985fc1b text/plain 243a-JqWRlJQlneozDrNNd1BdHIj0wpg",
  "templated/quantumultx/rules": "30057 b1313e6ac96d895014a788d2 text/plain 7569-sHCqtWnCLJLgTsdBKrte3r+kcUk",
  "templated/shadowrocket/nodes": "20124 d9e785eafd98519a1c61fccb text/plain 4e9c-5I9kswNPOWcqLP2sJy1KVgTDc5Q",
  "templated/shadowrocket/rules": "29577 1c14596d64ebbb4388ddf0af text/plain 7389-4b0g/DK82LKDK/fvuLzRnJ2uayw",
  "info/base64/nodes": "14056 2fe0fdd2ba76b46ad0be6f64 text/plain 36e8-kUGXOIQkgaV1XiQg0Dsn+wzXQu8",
  "info/base64/rules": "14056 2fe0fdd2ba76b46ad0be6f64 text/plain 36e8-kUGXOIQkgaV1XiQg0Dsn+wzXQu8",
  "info/clash/nodes": "16806 e6a3cc7839f926a0e4a37655 text/yaml 41a6-tQbRJqAQMqZ12oLK49YInfnuDqE",
  "info/clash/rules": "21997 dc26e7c9d471da0783d077e7 text/yaml 55ed-kYiPg+nPT6REPn9R/qPx4ThvSvM",
  "info/singbox/nodes": "23007 943258a3e39ee697f85061b1 application/json 59df-KSfzPySonpmPv6DDVEilZYs1JDY",
  "info/singbox/rules": "29174 c01d640ac89325fa26079a5b application/json 71f6-3/M8b8lTTcgrJUrK8p920q5QD3A",
  "info/v2rayjson/nodes": "90595 a51548fd65c895004be3f33e application/json 161e3-9pN/S67kNcLqPFadWN6EEE/uV1o",
  "info/v2rayjson/rules": "164035 46015dabe8745123428446fc application/json 280c3-sfT6tl58esB/a6WHJ5BWQANkCIA",
  "info/loon/nodes": "8810 a608a03450b1cbb4ba992455 text/plain 226a-5Ma1TqzZpHcd7BsPdh2+3974ugg",
  "info/loon/rules": "15693 df17e9a5090a76351cbd52d9 text/plain 3d4d-jDdxKIBnPlgrPiI+V8ObIxsF288",
  "info/surge/nodes": "4580 0c51f754dd3220da383e7841 text/plain 11e4-0prEQYiBZbkak/lY4HqG/hBSWz8",
  "info/surge/rules": "7585 cffa3f2c826c985ca805a694 text/plain 1da1-2oXd/9ibUd/b1bVKT5TJ2v5dNCU",
  "info/quantumultx/nodes": "6840 cd4ae48e59478b3bf2c830ec text/plain 1ab8-cGyUMJu4quzAMcUdLnZNXlAFtG0",
  "info/quantumultx/rules": "12104 2286841df67a81e9c7b78935 text/plain 2f48-3+AeXDLSjZOSOFudaKReeQZJxNg",
  "info/shadowrocket/nodes": "14056 2fe0fdd2ba76b46ad0be6f64 text/plain 36e8-kUGXOIQkgaV1XiQg0Dsn+wzXQu8",
  "info/shadowrocket/rules": "7928 ad6d7b54f516f2c847547cc4 text/plain 1ef8-k1ruhEZoikXaMMwfnRL2vBAXTbs",
  // Egern 原生 YAML（后加的；上面那些一个字节都没变）。
  "default/egern/nodes": "15964 560c66253430cc49edbf179a text/yaml 3e5c-Hnsprw0/8ydlGnE6qPud+UKDFYo",
  "default/egern/rules": "49005 0c27d6b0766aecfb64f34ae7 text/yaml bf6d-h9gcSbNGu4r6j+UFgvJj+uQnj6s",
  "scoped/egern/nodes": "7224 453faf986083e66eb2551ded text/yaml 1c38-cDICVmOs4mBU2zZrrsBpGuucDL0",
  "scoped/egern/rules": "44264 de523f610143d89c81dad9b7 text/yaml ace8-t7l7plDxsbKc+OoB9rjGrxMYjhE",
  "templated/egern/nodes": "17697 bedfd43984cfd7912afaa761 text/yaml 4521-mnZVhJztFqdGsH19pp2x/fE+B4A",
  "templated/egern/rules": "55728 4e8251645bc8e1b97db0e7bd text/yaml d9b0-cPpxdEBvOko03OZ2gYr1faGrgUw",
  "info/egern/nodes": "12184 886bedc59ecd76661c9b5405 text/yaml 2f98-kHga2fObHKGCmdsAER0p0mYEeuo",
  "info/egern/rules": "22482 a2f5fb8068e7d101c3346c62 text/yaml 57d2-4UuMOgCwhfyiBHjI6bqUyv07VkY",
  "ua:mihomo": "39632 8cf01a7ca126c10a0cb0823a text/yaml 9ad0-nkIfGPQAT9gXlAj3FxaDGA5Dy0Y",
  "ua:clash-verge": "45739 30168dbbb385230359c6ad32 text/yaml b2ab-EAKvYLlJI46V7NQsyKh2CEEpP9Q",
  "ua:stash": "45444 0979e34fe8126c545ea6e5c4 text/yaml b184-c4Ds55NuAKZy7dc2wf3YkAVXnGE",
  "ua:cmfa": "45739 30168dbbb385230359c6ad32 text/yaml b2ab-EAKvYLlJI46V7NQsyKh2CEEpP9Q",
  "ua:sfa": "52227 d63ee97b5646685d20978ad9 application/json cc03-KJIUkBMseshH+ow/JQtNsp8IjNc",
  "ua:sing-box": "52227 d63ee97b5646685d20978ad9 application/json cc03-KJIUkBMseshH+ow/JQtNsp8IjNc",
  "ua:v2rayn": "281766 326f0a4715ef8e10e1eb1343 application/json 44ca6-+yBaazW2aQUHT9958056BrFiVHg",
  "ua:v2rayn-old": "17232 fa33a2ebca5a00cb52cf907b text/plain 4350-Jwq6yn5I+Dmi3iQgNs+shRgw/sA",
  "ua:v2rayng": "281766 326f0a4715ef8e10e1eb1343 application/json 44ca6-+yBaazW2aQUHT9958056BrFiVHg",
  "ua:shadowrocket": "24166 66ce3f4fbb67b1cd3cc65cd4 text/plain 5e66-qWCXVsNu9ZrB+Ff2+PbLZP7Mst0",
  "ua:surge": "18158 ce78600d81883fd302e8fc24 text/plain 46ee-ZLnCMdLZtaJ/Q/qPe6PJPFSuY2E",
  "ua:loon": "32581 bb16f1b6405438e3af7370fc text/plain 7f45-Hbg7kITBLYzyfTKikUAAj6JE8q4",
  "ua:qx": "25780 1c34ff3b829d99d937c62e9e text/plain 64b4-fHWy2LjXyYYs8iOrqeZ7xuskpMM",
  "ua:hiddify": "17956 d1a3917acf5b173f489c9af0 text/plain 4624-Yl0gNV7ho56RaMXaasJkdWKvRfw",
  "ua:unknown": "45444 0979e34fe8126c545ea6e5c4 text/yaml b184-c4Ds55NuAKZy7dc2wf3YkAVXnGE",
  // Egern 的 UA 现在拿原生 YAML（以前是 Surge 格式，那时这一份不在表里）。
  "ua:egern": "48999 684fd14fe25373c45abc3a70 text/yaml bf67-Cp9ixrLYSaZRw79aW0FxAmWpWYU",
  "alias/mihomo": "39632 8cf01a7ca126c10a0cb0823a text/yaml 9ad0-nkIfGPQAT9gXlAj3FxaDGA5Dy0Y",
  "query/emoji-region": "18520 75ee85cfe2e3d2ac7dd830e3 text/yaml 4858-Zh3KRrW4IeN7nwF8FNIe0Ed154E",
  // ipVersion=4 / 6（后加的几份，上面那些一个字节都没变）：只用入口真实的那一种地址，没有的跳过并计数。
  "query/ipv6-clash": "13275 8995a1a7ef5839a65f9f6c0a text/yaml 33db-0BKh4gyAOA/oP0i9oXHsSRXJDLk",
  "query/ipv6-base64": "360 fdaee11de08039213cc1cac3 text/plain 168-mIbGRZJ1FwQyfNrbnRdPnJCE9zM",
  "query/ipv6-quantumultx": "7661 73cbee39b9c20880a85bf601 text/plain 1ded-YJxd7p8Z4givQPlF0ouCNsTxF8w",
  "query/ipv6-singbox": "1055 be51e9f1f38165eb91c1444f application/json 41f-yFCWbt4oKG6lSLUJ8/7gHxDj614",
  "query/ipv4-surge": "17009 1887c70303fb832f61a895ff text/plain 4271-OQgF8ycTo/qdeFUCUN8G5l0tCJY",
  "query/ipv6-none": "131 c81403fc1a78c5cb53d299c7 text/plain 83-WNQCHsuydKfbFcIVF8HG4M712vw",
  "query/ipversion-invalid": "27 bec05d82c3acf69c55f6d72c text/plain 1b-jMa2b09t8FykHuI7RcGFgWLauwE",
  // Egern：挂 Egern 模板（开头部分 + 自定义组 + 模板规则 + 两个模块）的完整配置、同一条的节点订阅，
  // 以及 Egern 的 UA 带 ?target=surge 照旧拿 Surge 格式（text/plain，不是 YAML）。
  "query/egern-template-rules": "49878 039dfb182b95c0e05ea27b84 text/yaml c2d6-UX5Yah76Bp7zdG5xOmRpHrrkuGc",
  "query/egern-template-nodes": "15964 560c66253430cc49edbf179a text/yaml 3e5c-Hnsprw0/8ydlGnE6qPud+UKDFYo",
  "query/egern-target-surge": "18171 cb7fdb10d53bdb6fe6ba7c6e text/plain 46fb-KRgoniLwkAhoss1K/IUwjZ8dlY4",
};

/**
 * 不是 200 的那几条（ipVersion：一个不剩回 422、写错回 400），没列的都必须是 200。
 * 带 ipVersion 的还要对上 X-ForwardX-Skipped-Entries（跳过几条）；不带的不许有这个头。
 */
const EXPECTED_STATUS: Record<string, number> = {
  "query/ipv6-none": 422,
  "query/ipversion-invalid": 400,
};
const EXPECTED_SKIPPED: Record<string, string> = {
  "query/ipv6-clash": "60",
  "query/ipv6-base64": "60",
  "query/ipv6-quantumultx": "60",
  "query/ipv6-singbox": "60",
  "query/ipv4-surge": "5",
  "query/ipv6-none": "42",
  "query/ipversion-invalid": "",
};

test("订阅金样：每种格式 × 客户端 × 令牌的输出逐字节不变（gzip 解压后也一样）", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "forwardx-sub-golden-"));
  try {
    const result = spawnSync(process.execPath, ["--import", "tsx", "server/proxySubBench.fixture.ts", "golden"], {
      cwd: process.cwd(),
      encoding: "utf8",
      timeout: 120_000,
      env: { ...process.env, DATABASE_TYPE: "sqlite", FORWARDX_TEST_DB: path.join(directory, "golden.db"), FORWARDX_LOG_DIR: path.join(directory, "logs") },
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const rows = result.stdout.split("\n").filter((line) => line.startsWith("{\"label\"")).map((line) => JSON.parse(line));
    const counts = rows.find((row) => row.label === "counts");
    assert.deepEqual(counts, { label: "counts", rules: 56, nodes: 40, visibleTemplates: 37 }, "固定账号的规模变了：金样已经不是同一份数据");
    const warm = rows.find((row) => row.label === "warm");
    assert.ok(warm && warm.checked >= Object.keys(GOLDEN).length * 5, "开着缓存的那一遍没跑");
    assert.deepEqual(warm.mismatches, [], "开着缓存时（命中、gzip / br / deflate）发出去的和冷的不一样");
    const seen = new Set<string>();
    const mismatches: string[] = [];
    for (const row of rows) {
      if (row.label === "counts" || row.label === "warm") continue;
      seen.add(row.label);
      assert.equal(row.status, EXPECTED_STATUS[row.label] ?? 200, `${row.label} 的状态码不对`);
      assert.equal(row.skipped, EXPECTED_SKIPPED[row.label] ?? "", `${row.label} 的 X-ForwardX-Skipped-Entries 不对`);
      assert.equal(row.gzipSame, true, `${row.label}：gzip 解压后和不压的不一样`);
      assert.match(row.type, /; charset=utf-8$/, row.label);
      const actual = `${row.bytes} ${row.sha256.slice(0, 24)} ${row.type.split(";")[0]} ${row.etag.replace(/^W\/"/, "").replace(/"$/, "")}`;
      if (GOLDEN[row.label] !== actual) mismatches.push(`${row.label}\n  金样 ${GOLDEN[row.label]}\n  现在 ${actual}`);
    }
    assert.deepEqual(mismatches, [], `订阅输出变了：\n${mismatches.join("\n")}`);
    assert.deepEqual([...seen].sort(), Object.keys(GOLDEN).sort(), "拉取的矩阵和金样对不上");
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
