// ========== 基础配置与存储 ==========
const DB_NAME = "newtab_wallpaper_db";
const DB_VERSION = 1;
const STORE_NAME = "wallpapers";
const DEFAULT_WALLPAPER_URL = ""; 
const STORAGE_KEY_BOOKMARKS = "customBookmarks";
const WEATHER_CACHE_KEY = "weather_data_cache_v2"; 
const WEATHER_CACHE_EXPIRE = 30 * 60 * 1000; 
const LAST_WALLPAPER_KEY = "last_wallpaper_id"; 
const STORAGE_KEY_ACTIVE_WALLPAPERS = "active_wallpaper_ids"; 
const DEFAULT_LAYOUT = { size: 48, gapX: 24, gapY: 24 };

const SEARCH_ENGINES = {
  bing: { name: "Bing", url: "https://www.bing.com/search?q=" },
  google: { name: "Google", url: "https://www.google.com/search?q=" },
  baidu: { name: "百度", url: "https://www.baidu.com/s?wd=" }
};

let currentEditingId = null; 
let tempUploadedIconData = null; 
let dragSrcIndex = null;

// ========== 辅助函数 ==========
function getFaviconUrl(pageUrl) {
  try {
    const domain = new URL(pageUrl).hostname;
    return `https://www.google.com/s2/favicons?sz=128&domain_url=${domain}`;
  } catch (e) { return ""; }
}

function normalizeUrl(url) {
  const trimmed = url.trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return "https://" + trimmed;
}

function compressIcon(file) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = (e) => {
      const img = new Image();
      img.src = e.target.result;
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const size = 128; 
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        const scale = Math.min(size / img.width, size / img.height);
        const w = img.width * scale;
        const h = img.height * scale;
        ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
        resolve(canvas.toDataURL('image/png'));
      };
      img.onerror = () => resolve(null);
    };
    reader.onerror = () => resolve(null);
  });
}

function createThumbnail(file) {
  return new Promise(resolve => {
    const img = new Image();
    img.src = URL.createObjectURL(file);
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const targetWidth = 240; // 提高清晰度
      const scale = targetWidth / img.width; 
      canvas.width = targetWidth;
      canvas.height = img.height * scale;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(blob => resolve(blob), 'image/jpeg', 0.85);
    };
    img.onerror = () => resolve(null);
  });
}

// ========== 壁纸选中逻辑 helpers ==========
function getActiveWallpaperIds() {
  const json = localStorage.getItem(STORAGE_KEY_ACTIVE_WALLPAPERS);
  return json ? JSON.parse(json) : [];
}

function toggleWallpaperActive(key) {
  let ids = getActiveWallpaperIds();
  if (ids.includes(key)) {
    ids = ids.filter(id => id !== key); 
  } else {
    ids.push(key); 
  }
  localStorage.setItem(STORAGE_KEY_ACTIVE_WALLPAPERS, JSON.stringify(ids));
  renderWallpaperGallery(); 
}

function addActiveWallpaperId(key) {
  let ids = getActiveWallpaperIds();
  if (!ids.includes(key)) {
    ids.push(key);
    localStorage.setItem(STORAGE_KEY_ACTIVE_WALLPAPERS, JSON.stringify(ids));
  }
}

// ========== 1. IndexedDB ==========
function openWallpaperDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
function saveWallpaperBlob(file) {
  return new Promise(async (resolve, reject) => {
    try {
      const thumb = await createThumbnail(file);
      openWallpaperDB().then((db) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        const key = String(Date.now());
        const data = { full: file, thumb: thumb };
        store.put(data, key);
        tx.oncomplete = () => {
          addActiveWallpaperId(key);
          resolve(key);
        };
        tx.onerror = () => reject(tx.error);
      }).catch(reject);
    } catch(e) { reject(e); }
  });
}

function loadRandomWallpaperData() {
  return new Promise((resolve, reject) => {
    openWallpaperDB().then((db) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const keyReq = store.getAllKeys();
      keyReq.onsuccess = () => {
        const allKeys = keyReq.result;
        if (!allKeys || allKeys.length === 0) { resolve(null); return; }
        
        let activeIds = getActiveWallpaperIds();
        activeIds = activeIds.filter(id => allKeys.includes(id));
        let candidates = activeIds.length > 0 ? activeIds : allKeys;

        const lastKey = localStorage.getItem(LAST_WALLPAPER_KEY);
        if (candidates.length > 1 && lastKey) {
          const filtered = candidates.filter(k => k !== lastKey);
          if (filtered.length > 0) candidates = filtered;
        }
        
        const randomKey = candidates[Math.floor(Math.random() * candidates.length)];
        localStorage.setItem(LAST_WALLPAPER_KEY, randomKey);
        
        const imgReq = store.get(randomKey);
        imgReq.onsuccess = () => resolve({ key: randomKey, data: imgReq.result });
        imgReq.onerror = () => reject(imgReq.error);
      };
      keyReq.onerror = () => reject(keyReq.error);
    }).catch(reject);
  });
}

function getAllWallpapers() {
  return new Promise((resolve, reject) => {
    openWallpaperDB().then((db) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.openCursor();
      const wallpapers = [];
      req.onsuccess = (event) => {
        const cursor = event.target.result;
        if (cursor) { wallpapers.push({ key: cursor.key, val: cursor.value }); cursor.continue(); } 
        else { resolve(wallpapers); }
      };
      req.onerror = () => reject(req.error);
    }).catch(reject);
  });
}

function deleteWallpaper(key) {
  return new Promise((resolve, reject) => {
    openWallpaperDB().then((db) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.delete(key);
      tx.oncomplete = () => {
        let ids = getActiveWallpaperIds();
        ids = ids.filter(id => id !== key);
        localStorage.setItem(STORAGE_KEY_ACTIVE_WALLPAPERS, JSON.stringify(ids));
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    });
  });
}

// ========== 渲染壁纸库 ==========
function renderWallpaperGallery() {
  const container = document.getElementById("wallpaper-gallery");
  if(!container) return;
  container.innerHTML = "<div style='color:#666;font-size:12px;'>加载中...</div>";
  
  getAllWallpapers().then(list => {
    container.innerHTML = "";
    if (list.length === 0) {
      container.innerHTML = "<div style='color:#666;font-size:12px;grid-column:1/-1;text-align:center;'>暂无壁纸</div>";
      return;
    }
    const activeIds = getActiveWallpaperIds();
    list.forEach(item => {
      const div = document.createElement("div");
      div.className = "wallpaper-thumb-item";
      if (activeIds.includes(item.key)) { div.classList.add("selected"); }
      div.onclick = (e) => {
        if(e.target.classList.contains("delete-wallpaper-btn")) return;
        toggleWallpaperActive(item.key);
      };
      const img = document.createElement("img");
      const isLegacy = (item.val instanceof Blob) || (item.val instanceof File);
      const displayBlob = isLegacy ? item.val : (item.val.thumb || item.val.full);
      img.src = URL.createObjectURL(displayBlob);
      
      const checkIndicator = document.createElement("div");
      checkIndicator.className = "check-indicator";
      checkIndicator.textContent = "✓";

      const delBtn = document.createElement("button");
      delBtn.className = "delete-wallpaper-btn";
      delBtn.textContent = "×";
      delBtn.onclick = async (e) => {
        e.stopPropagation();
        if(confirm("确定删除这张壁纸吗？")) {
          await deleteWallpaper(item.key);
          renderWallpaperGallery(); 
        }
      };
      div.appendChild(img); div.appendChild(checkIndicator); div.appendChild(delBtn);
      container.appendChild(div);
    });
  });
}

// ========== 2. 壁纸加载 ==========
async function initBackground() {
  const bgBack = document.getElementById("bg-back");
  const bgFront = document.getElementById("bg-front");
  
  if (bgBack && bgFront) {
    document.addEventListener('mousemove', (e) => {
      const moveX = (window.innerWidth / 2 - e.clientX) / 80;
      const moveY = (window.innerHeight / 2 - e.clientY) / 80;
      const style = `scale(1.05) translate(${moveX}px, ${moveY}px)`;
      bgBack.style.transform = style;
      bgFront.style.transform = style;
    });
  }

  let wallpaperData = null;
  try {
    const res = await loadRandomWallpaperData();
    if (res) wallpaperData = res.data;
  } catch (err) { console.error(err); }
  if (!wallpaperData && DEFAULT_WALLPAPER_URL) {
      const img = new Image(); img.src = DEFAULT_WALLPAPER_URL;
      img.onload = () => {
        if(bgBack) bgBack.style.backgroundImage = `url(${DEFAULT_WALLPAPER_URL})`;
        if(bgFront) {
          bgFront.style.opacity = 0;
          setTimeout(() => { bgFront.style.backgroundImage = `url(${DEFAULT_WALLPAPER_URL})`; bgFront.style.opacity = 1; }, 800);
        }
      };
      return;
  }
  if (wallpaperData) {
    const isLegacy = (wallpaperData instanceof Blob) || (wallpaperData instanceof File);
    const fullBlob = isLegacy ? wallpaperData : wallpaperData.full;
    const thumbBlob = isLegacy ? null : wallpaperData.thumb;
    const fullUrl = URL.createObjectURL(fullBlob);
    if (thumbBlob && bgBack) {
      const thumbUrl = URL.createObjectURL(thumbBlob);
      bgBack.style.backgroundImage = `url(${thumbUrl})`; bgBack.style.filter = "blur(20px)"; 
    }
    if(bgFront) {
      bgFront.style.opacity = 0;
      const img = new Image(); img.src = fullUrl;
      img.onload = () => {
        if(bgBack) { bgBack.style.backgroundImage = `url(${fullUrl})`; bgBack.style.filter = "none"; }
        bgFront.style.backgroundImage = `url(${fullUrl})`; bgFront.style.opacity = 1; 
        if(thumbBlob && bgBack) URL.revokeObjectURL(bgBack.style.backgroundImage); 
      };
    }
  } else if(bgFront) { bgFront.style.backgroundColor = "#121212"; }
}

// ========== 3. 时钟与天气 ==========
function getGreetingText(hours) {
  if (hours < 6) return "夜深了，世界很安静 🌙";
  if (hours < 9) return "早安，今天也要加油 ☀️";
  if (hours < 12) return "上午好，保持专注 💪";
  if (hours < 14) return "中午好，记得小憩片刻 🍱";
  if (hours < 18) return "下午好，喝杯茶提提神 ☕";
  if (hours < 23) return "晚上好，享受自由时光 📺";
  return "夜深了，早点休息 🌙";
}
function initClock() {
  const clockEl = document.getElementById("clock");
  const dateEl = document.getElementById("date-display"); 
  const greetingEl = document.getElementById("greeting");
  if(!clockEl) return;
  function update() {
    const now = new Date();
    const h = now.getHours();
    clockEl.textContent = `${String(h).padStart(2,"0")}:${String(now.getMinutes()).padStart(2,"0")}`;
    if(dateEl) {
        const dateOptions = { month: 'long', day: 'numeric', weekday: 'long' };
        dateEl.textContent = now.toLocaleDateString('zh-CN', dateOptions).replace(/ /g, " · "); 
    }
    if(greetingEl) greetingEl.textContent = getGreetingText(h);
  }
  update(); setInterval(update, 1000);
}
function renderWeatherUI(data) {
  const weatherEl = document.getElementById("weather");
  const popup = document.getElementById("weather-popup");
  const listEl = document.getElementById("forecast-list");
  if (!weatherEl || !data) return;
  const { icon, locationName, desc, temperature, forecast } = data;
  weatherEl.innerHTML = `<span class="weather-icon">${icon}</span> <span>${locationName} · ${desc} ${temperature}°C</span>`;
  if (forecast && listEl) {
    listEl.innerHTML = "";
    forecast.forEach(item => {
      const row = document.createElement("div"); row.className = "forecast-item";
      row.innerHTML = `<span class="forecast-day">${item.day}</span><span class="forecast-icon">${item.icon}</span><span class="forecast-temp">${item.min}° / ${item.max}°</span>`;
      listEl.appendChild(row);
    });
  }
  weatherEl.onclick = (e) => { e.stopPropagation(); if(popup) popup.classList.toggle("show"); };
  document.addEventListener("click", () => { if(popup) popup.classList.remove("show"); });
}
function initWeather() {
  const weatherEl = document.getElementById("weather"); if(!weatherEl) return;
  const cacheRaw = localStorage.getItem(WEATHER_CACHE_KEY);
  let hasCache = false;
  if (cacheRaw) {
    try { const cache = JSON.parse(cacheRaw); renderWeatherUI(cache.data); hasCache = true; if (Date.now() - cache.timestamp < WEATHER_CACHE_EXPIRE) return; } catch (e) { console.error(e); }
  }
  if (!navigator.geolocation) { if (!hasCache) weatherEl.textContent = "无法定位"; return; }
  navigator.geolocation.getCurrentPosition(async (pos) => {
    const { latitude, longitude } = pos.coords;
    try {
      const geoUrl = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${latitude}&lon=${longitude}&zoom=10&accept-language=zh-CN`;
      const geoRes = await fetch(geoUrl); const geoData = await geoRes.json();
      let locationName = "本地"; if (geoData && geoData.address) { const a = geoData.address; locationName = a.district || a.city || a.town || "本地"; }
      const wUrl = `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current_weather=true&daily=weathercode,temperature_2m_max,temperature_2m_min&timezone=auto`;
      const wRes = await fetch(wUrl); const wData = await wRes.json();
      if (wData && wData.current_weather) {
        const { temperature, weathercode } = wData.current_weather; const { desc, icon } = getWeatherInfo(weathercode);
        const forecast = [];
        if (wData.daily) {
          for(let i=0; i<3; i++) {
             const code = wData.daily.weathercode[i]; const max = Math.round(wData.daily.temperature_2m_max[i]); const min = Math.round(wData.daily.temperature_2m_min[i]); const info = getWeatherInfo(code);
             let dayName = "今天"; if(i===1) dayName = "明天"; if(i===2) dayName = "后天";
             forecast.push({ day: dayName, icon: info.icon, max, min });
          }
        }
        const weatherData = { icon, locationName, desc, temperature, forecast }; renderWeatherUI(weatherData); localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify({ timestamp: Date.now(), data: weatherData }));
      }
    } catch (e) { if (!hasCache) weatherEl.textContent = "天气获取失败"; }
  }, () => { if (!hasCache) weatherEl.textContent = "需定位权限"; });
}
function getWeatherInfo(code) {
  let r = { desc: "未知", icon: "🌤️" }; if (code === 0) r = { desc: "晴", icon: "☀️" }; else if ([1,2,3].includes(code)) r = { desc: "多云", icon: "⛅" }; else if ([45,48].includes(code)) r = { desc: "雾", icon: "🌫️" }; else if ([51,53,55,61,63,65].includes(code)) r = { desc: "雨", icon: "🌧️" }; else if ([71,73,75].includes(code)) r = { desc: "雪", icon: "🌨️" }; else if ([80,81,82,95,96,99].includes(code)) r = { desc: "雷雨", icon: "⛈️" }; return r;
}

// ========== 5. 搜索 ==========
function initSearchBox() {
  const input = document.getElementById("search-input"); const btn = document.getElementById("search-btn"); const iconImg = document.getElementById("search-engine-icon"); const listEl = document.getElementById("search-engine-list"); const iconWrapper = document.querySelector(".search-engine-wrapper");
  if(!input) return;
  let currentEngine = "bing";
  Object.entries(SEARCH_ENGINES).forEach(([key, engine]) => {
    const li = document.createElement("li"); const domain = new URL(engine.url).hostname; const favicon = `https://www.google.com/s2/favicons?sz=64&domain_url=${domain}`; li.innerHTML = `<img src="${favicon}"/> ${engine.name}`; li.onclick = (e) => { e.stopPropagation(); setEngine(key); if(listEl) listEl.style.display = "none"; }; if(listEl) listEl.appendChild(li);
  });
  function setEngine(key) { currentEngine = key; chrome.storage.local.set({ searchEngine: key }); const url = (SEARCH_ENGINES[key] || SEARCH_ENGINES.bing).url; const i = getFaviconUrl(url); if(i && iconImg) iconImg.src = i; input.focus(); }
  chrome.storage.local.get(["searchEngine"], (res) => { setEngine(res.searchEngine || "bing"); });
  if(iconWrapper) iconWrapper.addEventListener("click", (e) => { e.stopPropagation(); if(listEl) { const isHidden = listEl.style.display === "none"; listEl.style.display = isHidden ? "block" : "none"; } });
  document.addEventListener("click", () => { if(listEl) listEl.style.display = "none"; });
  function doSearch() { const txt = input.value.trim(); if (!txt) return; const engineConfig = SEARCH_ENGINES[currentEngine] || SEARCH_ENGINES.bing; let targetUrl = ""; if (/^(https?:\/\/)?[\w-]+\.[\w.-]+/.test(txt) && !txt.includes(" ")) { targetUrl = /^https?:\/\//i.test(txt) ? txt : "https://" + txt; } else { targetUrl = engineConfig.url + encodeURIComponent(txt); } chrome.tabs.update(undefined, { url: targetUrl }); }
  if(btn) btn.addEventListener("click", doSearch); input.addEventListener("keydown", (e) => { if (e.key === "Enter") doSearch(); });
}

// ========== 6. Speed Dial ==========
function getBookmarks(cb) { chrome.storage.local.get([STORAGE_KEY_BOOKMARKS], (res) => cb(res[STORAGE_KEY_BOOKMARKS] || [])); }
function setBookmarks(list, cb) { chrome.storage.local.set({ [STORAGE_KEY_BOOKMARKS]: list }, cb); }
function applySpeedDialStyles() {
  const size = localStorage.getItem("sd_size") || DEFAULT_LAYOUT.size; const gapX = localStorage.getItem("sd_gap_x") || DEFAULT_LAYOUT.gapX; const gapY = localStorage.getItem("sd_gap_y") || DEFAULT_LAYOUT.gapY;
  const container = document.getElementById("speed-dial");
  if (container) { container.style.setProperty("--icon-size", size + "px"); container.style.setProperty("--icon-gap-x", gapX + "px"); container.style.setProperty("--icon-gap-y", gapY + "px"); }
  const elSize = document.getElementById("setting-icon-size");
  if(elSize) { elSize.value = size; document.getElementById("val-icon-size").textContent = size + "px"; document.getElementById("setting-gap-x").value = gapX; document.getElementById("val-gap-x").textContent = gapX + "px"; document.getElementById("setting-gap-y").value = gapY; document.getElementById("val-gap-y").textContent = gapY + "px"; }
}
function renderSpeedDial() {
  const container = document.getElementById("speed-dial"); if(!container) return;
  getBookmarks((list) => {
    container.innerHTML = ""; if (!list.length) return;
    const fragment = document.createDocumentFragment();
    list.forEach((b, index) => {
      const item = document.createElement("a"); item.className = "speed-dial-item"; item.href = b.url; item.target = "_self"; item.dataset.title = b.title || "无标题";
      item.draggable = true; item.dataset.index = index;
      const iconImg = document.createElement("img");
      if (b.iconData) { iconImg.src = b.iconData; } else { iconImg.src = getFaviconUrl(b.url); iconImg.onerror = () => { iconImg.style.display = 'none'; }; }
      iconImg.draggable = false; item.appendChild(iconImg); addDragEvents(item); fragment.appendChild(item);
    });
    container.appendChild(fragment);
  });
}
function addDragEvents(item) {
  item.addEventListener('dragstart', (e) => { dragSrcIndex = Number(item.dataset.index); item.classList.add('is-dragging'); e.dataTransfer.effectAllowed = 'move'; });
  item.addEventListener('dragend', () => { item.classList.remove('is-dragging'); document.querySelectorAll('.speed-dial-item').forEach(el => el.classList.remove('drag-over')); });
  item.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; return false; });
  item.addEventListener('dragenter', (e) => { const target = e.target.closest('.speed-dial-item'); if (target && Number(target.dataset.index) !== dragSrcIndex) target.classList.add('drag-over'); });
  item.addEventListener('dragleave', (e) => { const target = e.target.closest('.speed-dial-item'); if (target) target.classList.remove('drag-over'); });
  item.addEventListener('drop', (e) => { e.stopPropagation(); const targetItem = e.target.closest('.speed-dial-item'); if (dragSrcIndex !== null && targetItem) { const dragDestIndex = Number(targetItem.dataset.index); if (dragSrcIndex !== dragDestIndex) reorderBookmarks(dragSrcIndex, dragDestIndex); } return false; });
}
function reorderBookmarks(fromIndex, toIndex) {
  getBookmarks((list) => { const newList = [...list]; const [movedItem] = newList.splice(fromIndex, 1); newList.splice(toIndex, 0, movedItem); setBookmarks(newList, () => { renderSpeedDial(); renderSettingsList(); }); });
}
function renderSettingsList() {
  const container = document.getElementById("settings-bookmarks-list"); if(!container) return;
  getBookmarks((list) => {
    container.innerHTML = "";
    if (!list.length) { container.innerHTML = "<div style='color:#777;text-align:center;font-size:12px;'>列表为空</div>"; return; }
    list.forEach((b) => {
      const row = document.createElement("div"); row.className = "setting-bookmark-row"; row.style.alignItems = "center";
      const iconPreview = document.createElement("img"); iconPreview.src = b.iconData || getFaviconUrl(b.url); iconPreview.style.width = "24px"; iconPreview.style.height = "24px"; iconPreview.style.marginRight = "10px"; iconPreview.style.borderRadius = "4px"; iconPreview.style.objectFit = "contain"; iconPreview.style.backgroundColor = "rgba(255,255,255,0.1)";
      const left = document.createElement("div"); left.style.overflow="hidden"; left.style.textOverflow="ellipsis"; left.style.whiteSpace="nowrap"; left.style.flex="1"; left.style.display = "flex"; left.style.alignItems = "center";
      const link = document.createElement("a"); link.href = b.url; link.target = "_blank"; link.textContent = b.title || b.url; left.appendChild(iconPreview); left.appendChild(link);
      const editBtn = document.createElement("button"); editBtn.className = "btn-mini"; editBtn.textContent = "✎ 编辑"; editBtn.onclick = () => startEditBookmark(b);
      const delBtn = document.createElement("button"); delBtn.className = "btn-mini btn-delete"; delBtn.textContent = "删"; delBtn.onclick = () => { if(confirm("确定删除吗？")) { const newList = list.filter(item => item.id !== b.id); setBookmarks(newList, () => { renderSettingsList(); renderSpeedDial(); if(currentEditingId === b.id) resetForm(); }); } };
      row.appendChild(left); row.appendChild(editBtn); row.appendChild(delBtn); container.appendChild(row);
    });
  });
}
function startEditBookmark(item) { currentEditingId = item.id; tempUploadedIconData = item.iconData || null; const titleInput = document.getElementById("bookmark-title-input"); const urlInput = document.getElementById("bookmark-url-input"); const addBtn = document.getElementById("add-bookmark-btn"); const cancelBtn = document.getElementById("cancel-edit-btn"); if(titleInput) titleInput.value = item.title; if(urlInput) urlInput.value = item.url; if(addBtn) addBtn.textContent = "保存修改"; if(cancelBtn) cancelBtn.style.display = "block"; updateUploadPreview(tempUploadedIconData || getFaviconUrl(item.url)); }
function resetForm() { currentEditingId = null; tempUploadedIconData = null; const t = document.getElementById("bookmark-title-input"); if(t) t.value = ""; const u = document.getElementById("bookmark-url-input"); if(u) u.value = ""; const f = document.getElementById("bookmark-icon-file"); if(f) f.value = ""; const addBtn = document.getElementById("add-bookmark-btn"); const cancelBtn = document.getElementById("cancel-edit-btn"); if(addBtn) addBtn.textContent = "添加书签"; if(cancelBtn) cancelBtn.style.display = "none"; updateUploadPreview(null); }
function updateUploadPreview(src) { const previewImg = document.getElementById("upload-preview"); const uploadLabel = document.getElementById("icon-upload-label"); const uploadPlaceholder = document.getElementById("upload-placeholder-content"); const clearBtn = document.getElementById("icon-clear-btn"); if (src) { if(previewImg) { previewImg.src = src; previewImg.style.display = "block"; } if(uploadPlaceholder) uploadPlaceholder.style.display = "none"; if(uploadLabel) uploadLabel.classList.add("has-file"); if(clearBtn) clearBtn.style.display = "flex"; } else { if(previewImg) { previewImg.src = ""; previewImg.style.display = "none"; } if(uploadPlaceholder) uploadPlaceholder.style.display = "flex"; if(uploadLabel) uploadLabel.classList.remove("has-file"); if(clearBtn) clearBtn.style.display = "none"; } }
function handleSaveBookmark() { const titleInput = document.getElementById("bookmark-title-input"); const urlInput = document.getElementById("bookmark-url-input"); if(!titleInput || !urlInput) return; const rawUrl = normalizeUrl(urlInput.value); if (!rawUrl) { alert("请输入有效网址"); return; } const title = titleInput.value.trim() || rawUrl; getBookmarks((list) => { if (currentEditingId) { const newList = list.map(item => { if (item.id === currentEditingId) { return { ...item, title: title, url: rawUrl, iconData: tempUploadedIconData }; } return item; }); setBookmarks(newList, () => { renderSettingsList(); renderSpeedDial(); resetForm(); }); } else { const newItem = { id: Date.now().toString(), title, url: rawUrl, iconData: tempUploadedIconData }; setBookmarks([...list, newItem], () => { renderSettingsList(); renderSpeedDial(); resetForm(); }); } }); }

function initSettingsModal() {
  const modal = document.getElementById("settings-modal");
  const openBtn = document.getElementById("open-options");
  const closeBtn = document.getElementById("close-settings-btn");
  if (!modal || !openBtn || !closeBtn) { console.error("Critical elements missing. Check HTML."); return; }
  
  const wallpaperInput = document.getElementById("wallpaper-input");
  const addBtn = document.getElementById("add-bookmark-btn");
  const cancelBtn = document.getElementById("cancel-edit-btn");
  const toggleEdgeBtn = document.getElementById("toggle-edge-bookmarks");
  const clearBtn = document.getElementById("icon-clear-btn");
  const pasteBtn = document.getElementById("icon-paste-btn");

  setupExportImport(); 

  openBtn.addEventListener("click", () => {
    modal.style.display = "flex"; requestAnimationFrame(() => modal.classList.add("show"));
    renderSettingsList(); renderWallpaperGallery(); applySpeedDialStyles(); resetForm();
  });
  function closeModal() { modal.classList.remove("show"); setTimeout(() => { modal.style.display = "none"; resetForm(); }, 300); }
  closeBtn.addEventListener("click", closeModal);
  modal.addEventListener("click", (e) => { if (e.target === modal) closeModal(); });

  const elSize = document.getElementById("setting-icon-size");
  const elGapX = document.getElementById("setting-gap-x");
  const elGapY = document.getElementById("setting-gap-y");
  function bindSlider(el, key, cssVar, displayId, suffix="px") {
    if(!el) return;
    el.addEventListener("input", (e) => {
      const val = e.target.value; localStorage.setItem(key, val);
      document.getElementById(displayId).textContent = val + suffix;
      document.getElementById("speed-dial").style.setProperty(cssVar, val + suffix);
    });
  }
  bindSlider(elSize, "sd_size", "--icon-size", "val-icon-size");
  bindSlider(elGapX, "sd_gap_x", "--icon-gap-x", "val-gap-x");
  bindSlider(elGapY, "sd_gap_y", "--icon-gap-y", "val-gap-y");

  // Tab 切换逻辑
  const tabItems = document.querySelectorAll(".sidebar-menu .menu-item");
  const tabContents = document.querySelectorAll(".tab-content");
  tabItems.forEach(item => {
    item.addEventListener("click", () => {
      tabItems.forEach(el => el.classList.remove("active"));
      tabContents.forEach(el => el.classList.remove("active"));
      item.classList.add("active");
      const targetId = item.getAttribute("data-tab");
      const targetContent = document.getElementById(targetId);
      if(targetContent) targetContent.classList.add("active");
    });
  });

  const fileInput = document.getElementById("bookmark-icon-file");
  if(fileInput) {
    fileInput.addEventListener("change", async (e) => {
      const file = e.target.files[0];
      if (file) { tempUploadedIconData = await compressIcon(file); updateUploadPreview(tempUploadedIconData); }
    });
  }
  if(clearBtn) { clearBtn.addEventListener("click", () => { tempUploadedIconData = null; if(fileInput) fileInput.value = ""; updateUploadPreview(null); }); }
  if(pasteBtn) {
    pasteBtn.addEventListener("click", async () => {
      try {
        const items = await navigator.clipboard.read();
        for (const item of items) {
          const imageTypes = item.types.filter(type => type.startsWith('image/'));
          if (imageTypes.length > 0) { const blob = await item.getType(imageTypes[0]); tempUploadedIconData = await compressIcon(blob); updateUploadPreview(tempUploadedIconData); return; }
        }
        alert("剪贴板里没有图片");
      } catch (err) { console.error(err); alert("无法读取剪贴板图片，请确保已授予权限或使用Ctrl+V"); }
    });
  }
  document.addEventListener("paste", async (e) => {
    if (modal.style.display === "none") return;
    const items = e.clipboardData.items;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.indexOf("image") !== -1) {
        const file = items[i].getAsFile(); tempUploadedIconData = await compressIcon(file); updateUploadPreview(tempUploadedIconData); e.preventDefault(); break;
      }
    }
  });

  if(wallpaperInput) {
    wallpaperInput.addEventListener("change", async () => {
      const file = wallpaperInput.files[0]; if (!file) return;
      if (file.size > 15 * 1024 * 1024) { alert("图片过大 (>15MB)"); return; }
      try { await saveWallpaperBlob(file); alert("壁纸添加成功！"); renderWallpaperGallery(); const all = await getAllWallpapers(); if(all.length === 1) initBackground(); } catch (e) { alert("保存失败: " + e.message); } wallpaperInput.value = "";
    });
  }

  if(addBtn) addBtn.addEventListener("click", handleSaveBookmark);
  if(cancelBtn) cancelBtn.addEventListener("click", resetForm);
  if(toggleEdgeBtn) {
    toggleEdgeBtn.addEventListener("click", () => {
      const container = document.getElementById("edge-bookmarks-container");
      if (container.style.display === "none") { container.style.display = "block"; toggleEdgeBtn.textContent = "隐藏 Edge 书签"; loadEdgeBookmarks(container); } 
      else { container.style.display = "none"; toggleEdgeBtn.textContent = "展开 Edge 书签树"; }
    });
  }
}

// 核心修复函数
function loadEdgeBookmarks(container) {
  chrome.bookmarks.getTree((tree) => {
    container.innerHTML = "";
    if (!tree[0].children.length) { container.textContent = "无书签"; return; }
    function renderNode(node, parent) {
      if (node.url) {
        const div = document.createElement("div"); div.className = "edge-item"; div.style.display = "flex"; div.style.justifyContent="space-between"; div.style.padding="4px 0";
        div.innerHTML = `<span style="color:#ccc;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-right:10px;">${node.title||node.url}</span>`;
        const btn = document.createElement("button"); btn.className = "secondary-btn"; btn.textContent = "+";
        btn.onclick = () => {
          // 1. 填充数据
          const t = document.getElementById("bookmark-title-input"); if(t) t.value = node.title;
          const u = document.getElementById("bookmark-url-input"); if(u) u.value = node.url;
          // 2. 清理旧状态 (退出编辑模式)
          updateUploadPreview(null); tempUploadedIconData = null;
          currentEditingId = null;
          const addBtn = document.getElementById("add-bookmark-btn");
          const cancelBtn = document.getElementById("cancel-edit-btn");
          if(addBtn) addBtn.textContent = "添加书签";
          if(cancelBtn) cancelBtn.style.display = "none";
          
          // 3. 关键修复：自动跳转到“书签管理”Tab
          const bookmarkTab = document.querySelector('.menu-item[data-tab="tab-bookmarks"]');
          if(bookmarkTab) bookmarkTab.click();
        };
        div.appendChild(btn); parent.appendChild(div);
      } else {
        const folder = document.createElement("div"); folder.style.marginLeft = "15px"; folder.style.marginTop = "5px";
        folder.innerHTML = `<div style="font-weight:bold;color:#666;font-size:12px;">📂 ${node.title||"文件夹"}</div>`;
        if(node.children) node.children.forEach(c => renderNode(c, folder));
        parent.appendChild(folder);
      }
    }
    tree[0].children.forEach(c => renderNode(c, container));
  });
}

function setupExportImport() {
  const exportBtn = document.getElementById("export-btn"); const importBtnTrigger = document.getElementById("import-btn-trigger"); const importInput = document.getElementById("import-file-input");
  if(exportBtn) {
    exportBtn.addEventListener("click", () => {
      const data = { bookmarks: JSON.parse(localStorage.getItem(STORAGE_KEY_BOOKMARKS) || "[]"), searchEngine: localStorage.getItem("searchEngine") || "bing", exportedAt: Date.now() };
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }); const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = `newtab-config-${new Date().toISOString().slice(0,10)}.json`; a.click();
    });
  }
  if(importBtnTrigger && importInput) {
    importBtnTrigger.addEventListener("click", () => importInput.click());
    importInput.addEventListener("change", (e) => {
      const file = e.target.files[0]; if (!file) return; const reader = new FileReader();
      reader.onload = (ev) => {
        try {
          const data = JSON.parse(ev.target.result); if (data.bookmarks) localStorage.setItem(STORAGE_KEY_BOOKMARKS, JSON.stringify(data.bookmarks)); if (data.searchEngine) localStorage.setItem("searchEngine", data.searchEngine); chrome.storage.local.set({ [STORAGE_KEY_BOOKMARKS]: data.bookmarks, searchEngine: data.searchEngine }, () => { alert("导入成功，页面将刷新"); location.reload(); });
        } catch (err) { alert("文件格式错误"); }
      }; reader.readAsText(file); importInput.value = "";
    });
  }
}

document.addEventListener("DOMContentLoaded", () => {
  initBackground(); initClock(); initWeather(); initSearchBox();
  applySpeedDialStyles(); renderSpeedDial(); initSettingsModal();
});