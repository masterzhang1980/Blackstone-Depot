(function(root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.BlackstoneUpdates = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function() {
  "use strict";
  const origin = "https://blkstone.net", interval = 6 * 60 * 60 * 1e3, snooze = 24 * 60 * 60 * 1e3;
  const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  function androidRelease(data) {
    const row = data?.android;
    if (data?.schemaVersion !== 1 || !/^v\d+\.\d+$/.test(data.version) || row?.available !== true || row.url !== `/downloads/blackstone-${data.version}-android.apk` || !Number.isSafeInteger(row.versionCode) || row.versionCode < 1 || !/^\d+\.\d+\.\d+$/.test(row.versionName) || !Number.isSafeInteger(row.bytes) || row.bytes < 1 || !/^\d+\.\d+$/.test(row.minimumOS) || !/^[a-f0-9]{64}$/.test(row.sha256) || row.buildType !== "release") throw new Error("Invalid Android release");
    const notes = data.notes || {}, clean = (lang) => Array.isArray(notes[lang]) ? notes[lang].filter((line) => typeof line === "string" && line.trim()).slice(0, 8).map((line) => line.slice(0, 300)) : [];
    return { ...row, version: data.version, publishedAt: /^\d{4}-\d{2}-\d{2}$/.test(data.publishedAt) ? data.publishedAt : "", notes: { zh: clean("zh"), en: clean("en") } };
  }
  function currentBuild(info) {
    if (info?.id !== "net.blkstone.radio" || !/^\d+\.\d+\.\d+$/.test(info.version) || !/^\d+$/.test(String(info.build))) throw new Error("Invalid installed version");
    const build = Number(info.build);
    if (!Number.isSafeInteger(build) || build < 1) throw new Error("Invalid installed build");
    return { version: info.version, build };
  }
  function create({ root, native, english = () => false, storage = globalThis.localStorage, now = Date.now }) {
    let staged = "", prepared = "";
    let installed = null, latest = null, status = "idle", busy = false, opening = false, lastCheck = null, inFlight = null, manualPending = false, notice = "";
    const text = (zh, en) => english() ? en : zh, newer = () => !!installed && !!latest && !staged && latest.versionCode > installed.build;
    function deferred() {
      try {
        const row = JSON.parse(storage.getItem("blackstone-app-update-later"));
        return row?.build === latest?.versionCode && Number.isFinite(row.until) && row.until > now() && row.until <= now() + snooze;
      } catch {
        return false;
      }
    }
    function notes() {
      const list = latest?.notes[english() ? "en" : "zh"] || [];
      return list.length ? `<ul class="update-notes">${list.map((line) => `<li>${escape(line)}</li>`).join("")}</ul>` : "";
    }
    const downloadButton = () => {
      const label=opening ? text('准备中…','Preparing…') : prepared==='downloaded' ? text('确认安装','Install update') : text('下载更新','Download update');
      return `<button type="button" class="primary-button" data-update-action="download" ${opening?'disabled':''}>${label}</button>`;
    };
    async function stage(install) {
      const result=await native.stageUpdate(latest,install);
      prepared=result?.status;
      if(prepared==='staged'||prepared==='current'){
        staged=latest.version;
        notice=prepared==='staged'?text('界面更新已就绪，下次启动生效。','The interface will update on next launch.'):'';
      }else if(prepared==='permission')notice=text('请在系统中允许本应用安装更新，返回后再次点确认安装。','Allow installs from this app in Android settings, then tap Install again.');
      else if(prepared==='metered')notice=text('将在非计费网络自动下载，也可手动下载。','Waiting for an unmetered network. You can also download now.');
      else if(prepared==='downloaded')notice=text('安装包已验证，请确认安装。','Download verified. Confirm installation to continue.');
      else if(prepared!=='installer')throw Error('Unexpected update state');
    }
    function render() {
      const badge = root.querySelector("[data-account-update]");
      if (badge) {
        badge.hidden = !newer();
        badge.textContent = badge.hidden ? "" : text("有新版本", "Update available");
      }
      const banner = root.querySelector("#app-update-banner");
      if (banner) {
        banner.hidden = !(newer() && !deferred());
        banner.innerHTML = banner.hidden ? "" : `<div><strong>${text("\u53D1\u73B0\u65B0\u7248\u672C", "New version available")} ${escape(latest.versionName)}</strong><p>${text("\u66F4\u65B0\u540E\u7EE7\u7EED\u6536\u542C\uFF0C\u8D26\u53F7\u548C\u672C\u673A\u8D44\u6599\u4F1A\u4FDD\u7559\u3002", "Keep listening with the latest version. Your account and local data stay in place.")}</p></div><div class="button-row">${downloadButton()}<button type="button" class="quiet-button" data-update-action="later">${text("\u7A0D\u540E\u63D0\u9192", "Remind me later")}</button></div>`;
      }
      for (const el of root.querySelectorAll("[data-app-update-settings]")) {
        const heading = staged ? (prepared==='staged'?text('界面更新已就绪','Interface update ready'):text('界面已是最新版本','Interface up to date'))+' · '+escape(staged) : newer() ? text("\u53D1\u73B0\u65B0\u7248\u672C", "New version available") : status === "ready" ? text("\u5DF2\u662F\u6700\u65B0\u7248\u672C", "You\u2019re up to date") : status === "error" ? text("\u6682\u65F6\u65E0\u6CD5\u68C0\u67E5\u66F4\u65B0", "Unable to check for updates") : text("App \u7248\u672C\u66F4\u65B0", "App updates");
        el.innerHTML = `<h2>${heading}</h2>${installed ? `<p class="hint">${text("\u5F53\u524D\u7248\u672C", "Installed version")} ${escape(installed.version)} \xB7 build ${installed.build}</p>` : ""}${busy ? `<p class="hint" role="status">${text("\u6B63\u5728\u68C0\u67E5\u66F4\u65B0\u2026", "Checking for updates\u2026")}</p>` : ""}${newer() ? `<p>${text("\u6700\u65B0\u7248\u672C", "Latest version")} ${escape(latest.versionName)} \xB7 ${escape(latest.version)} \xB7 ${(latest.bytes / 1048576).toFixed(1)} MB${latest.publishedAt ? " \xB7 " + escape(latest.publishedAt) : ""}</p>${notes()}${downloadButton()}<p class="hint">${native.stageUpdate?text("界面更新将在下次启动生效。升级原生功能需按系统提示安装。","Interface updates apply on next launch. Confirm native upgrades in Android."):text("\u4E0B\u8F7D\u540E\u6253\u5F00 APK\uFF0C\u6309\u7CFB\u7EDF\u63D0\u793A\u8986\u76D6\u5B89\u88C5\uFF0C\u65E0\u9700\u5378\u8F7D\u65E7\u7248\u3002", "Open the downloaded APK and follow Android\u2019s update prompts. There is no need to uninstall the previous version.")}</p>` : ""}${status === "error" ? `<p class="hint">${text("\u8BF7\u68C0\u67E5\u7F51\u7EDC\u540E\u91CD\u8BD5\u3002\u6682\u65F6\u65E0\u6CD5\u786E\u8BA4\u662F\u5426\u6709\u65B0\u7248\u672C\u3002", "Check your connection and try again. The latest version could not be confirmed.")}</p>` : ""}<button type="button" class="line-button" data-update-action="check" ${busy ? "disabled" : ""}>${text("\u68C0\u67E5\u66F4\u65B0", "Check for updates")}</button>${notice ? `<p class="hint" role="status">${escape(notice)}</p>` : ""}`;
      }
    }
    async function check(manual = false) {
      if (native?.platform !== "android" || opening) return;
      if (manual) manualPending = true;
      if (inFlight) return inFlight;
      if (!manual && lastCheck !== null && now() - lastCheck < interval) return;
      busy = true;
      notice = "";
      render();
      inFlight = (async () => {
        try {
          installed = currentBuild(await native.getAppInfo());
          latest = androidRelease(await native.fetchAppRelease());
          staged=prepared='';
          if(newer() && native.stageUpdate) {
            await stage(false);
          }
          status = "ready";
          lastCheck = prepared==='metered'?null:now();
          if (manualPending) try {
            storage.removeItem("blackstone-app-update-later");
          } catch {
          }
        } catch {
          lastCheck = null;
          staged=prepared='';
          status = "error";
          latest = null;
        } finally {
          busy = false;
          manualPending = false;
          inFlight = null;
          render();
        }
      })();
      return inFlight;
    }
    async function download() {
      if (!newer() || opening) return;
      opening = true;
      notice = "";
      render();
      try {
        if(native.stageUpdate){await stage(true);return;}
        await native.openUpdateDownload(origin + latest.url);
        notice = text("\u5DF2\u6253\u5F00\u6D4F\u89C8\u5668\u3002\u4E0B\u8F7D\u5B8C\u6210\u540E\u6253\u5F00 APK \u5B89\u88C5\u66F4\u65B0\u3002", "The browser is open. Open the APK after downloading to install the update.");
      } catch {
        notice = text("\u65E0\u6CD5\u6253\u5F00\u4E0B\u8F7D\uFF0C\u8BF7\u5728\u6D4F\u89C8\u5668\u8BBF\u95EE blkstone.net/app\u3002", "Unable to open the download. Visit blkstone.net/app in your browser.");
      } finally {
        opening = false;
        render();
      }
    }
    root.addEventListener("click", (event) => {
      const action = event.target.closest?.("[data-update-action]")?.dataset.updateAction;
      if (!action) return;
      if (action === "check") check(true);
      if (action === "download") download();
      if (action === "later" && latest) {
        try {
          storage.setItem("blackstone-app-update-later", JSON.stringify({ build: latest.versionCode, until: now() + snooze }));
        } catch {
        }
        render();
      }
    });
    return { check, render };
  }
  return { androidRelease, currentBuild, create };
});
