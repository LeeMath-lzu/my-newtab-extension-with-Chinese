// ========== 常量定义 (Constants) ==========
const CONFIG = {
  DB_NAME: "newtab_wallpaper_db",
  DB_VERSION: 1,
  STORE_NAME: "wallpapers",
  STORAGE_KEYS: {
    BOOKMARKS: "customBookmarks",
    WEATHER_CACHE: "weather_data_cache_v2",
    ACTIVE_WALLPAPERS: "active_wallpaper_ids",
    LAST_WALLPAPER: "last_wallpaper_id",
    THEME_COLOR: "theme_color",
    SEARCH_ENGINE_URL: "active_search_engine_url",
    CUSTOM_ENGINES: "custom_search_engines_list"
  },
  DEFAULT_LAYOUT: { size: 48, gapX: 24, gapY: 24 }
};

const DEFAULT_ENGINES = [
  { name: "Bing", url: "https://www.bing.com/search?q=" },
  { name: "Google", url: "https://www.google.com/search?q=" },
  { name: "Baidu", url: "https://www.baidu.com/s?wd=" }
];

// 全局状态
let state = {
  currentEditingId: null,
  tempUploadedIconData: null,
  dragSrcIndex: null
};

// ========== 工具函数 (Utils) ==========
const Utils = {
  getFaviconUrl(pageUrl) {
    try {
      const domain = new URL(pageUrl).hostname;
      return `https://www.google.com/s2/favicons?sz=64&domain_url=${domain}`;
    } catch (e) { return ""; }
  },

  normalizeUrl(url) {
    const trimmed = url.trim();
    if (!trimmed) return "";
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return "https://" + trimmed;
  },

  compressIcon(file) {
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
  },

  createThumbnail(file) {
    return new Promise(resolve => {
      const img = new Image();
      img.src = URL.createObjectURL(file);
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const targetWidth = 240; 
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
  },
  
  createElement(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    return el;
  }
};

// ========== 模块 1: 数据库与壁纸 ==========
const WallpaperManager = {
  openDB() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(CONFIG.DB_NAME, CONFIG.DB_VERSION);
      request.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains(CONFIG.STORE_NAME)) db.createObjectStore(CONFIG.STORE_NAME);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  },

  saveBlob(file) {
    return new Promise(async (resolve, reject) => {
      try {
        const thumb = await Utils.createThumbnail(file);
        this.openDB().then((db) => {
          const tx = db.transaction(CONFIG.STORE_NAME, "readwrite");
          const store = tx.objectStore(CONFIG.STORE_NAME);
          const key = String(Date.now());
          const data = { full: file, thumb: thumb };
          store.put(data, key);
          tx.oncomplete = () => {
            this.addActiveId(key);
            resolve(key);
          };
          tx.onerror = () => reject(tx.error);
        }).catch(reject);
      } catch(e) { reject(e); }
    });
  },

  getActiveIds() {
    const json = localStorage.getItem(CONFIG.STORAGE_KEYS.ACTIVE_WALLPAPERS);
    return json ? JSON.parse(json) : [];
  },

  addActiveId(key) {
    let ids = this.getActiveIds();
    if (!ids.includes(key)) {
      ids.push(key);
      localStorage.setItem(CONFIG.STORAGE_KEYS.ACTIVE_WALLPAPERS, JSON.stringify(ids));
    }
  },

  toggleActive(key) {
    let ids = this.getActiveIds();
    if (ids.includes(key)) {
      ids = ids.filter(id => id !== key); 
    } else {
      ids.push(key); 
    }
    localStorage.setItem(CONFIG.STORAGE_KEYS.ACTIVE_WALLPAPERS, JSON.stringify(ids));
    this.renderGallery(); 
  },

  getAll() {
    return new Promise((resolve, reject) => {
      this.openDB().then((db) => {
        const tx = db.transaction(CONFIG.STORE_NAME, "readonly");
        const store = tx.objectStore(CONFIG.STORE_NAME);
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
  },

  async delete(key) {
    return new Promise((resolve, reject) => {
      this.openDB().then((db) => {
        const tx = db.transaction(CONFIG.STORE_NAME, "readwrite");
        const store = tx.objectStore(CONFIG.STORE_NAME);
        store.delete(key);
        tx.oncomplete = () => {
          let ids = this.getActiveIds();
          ids = ids.filter(id => id !== key);
          localStorage.setItem(CONFIG.STORAGE_KEYS.ACTIVE_WALLPAPERS, JSON.stringify(ids));
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      });
    });
  },

  async loadRandom() {
    return new Promise((resolve, reject) => {
      this.openDB().then((db) => {
        const tx = db.transaction(CONFIG.STORE_NAME, "readonly");
        const store = tx.objectStore(CONFIG.STORE_NAME);
        const keyReq = store.getAllKeys();
        keyReq.onsuccess = () => {
          const allKeys = keyReq.result;
          if (!allKeys || allKeys.length === 0) { resolve(null); return; }
          
          let activeIds = this.getActiveIds();
          activeIds = activeIds.filter(id => allKeys.includes(id));
          let candidates = activeIds.length > 0 ? activeIds : allKeys;

          const lastKey = localStorage.getItem(CONFIG.STORAGE_KEYS.LAST_WALLPAPER);
          if (candidates.length > 1 && lastKey) {
            const filtered = candidates.filter(k => k !== lastKey);
            if (filtered.length > 0) candidates = filtered;
          }
          
          const randomKey = candidates[Math.floor(Math.random() * candidates.length)];
          localStorage.setItem(CONFIG.STORAGE_KEYS.LAST_WALLPAPER, randomKey);
          
          const imgReq = store.get(randomKey);
          imgReq.onsuccess = () => resolve({ key: randomKey, data: imgReq.result });
          imgReq.onerror = () => reject(imgReq.error);
        };
        keyReq.onerror = () => reject(keyReq.error);
      }).catch(reject);
    });
  },

  renderGallery() {
    const container = document.getElementById("wallpaper-gallery");
    if(!container) return;
    container.innerHTML = "<div style='color:#666;font-size:12px;'>加载中...</div>";
    
    this.getAll().then(list => {
      container.innerHTML = "";
      if (list.length === 0) {
        container.innerHTML = "<div style='color:#666;font-size:12px;grid-column:1/-1;text-align:center;'>暂无壁纸</div>";
        return;
      }
      const activeIds = this.getActiveIds();
      list.forEach(item => {
        const div = Utils.createElement("div", "wallpaper-thumb-item");
        if (activeIds.includes(item.key)) div.classList.add("selected");
        
        div.onclick = (e) => {
          if(e.target.classList.contains("delete-wallpaper-btn")) return;
          this.toggleActive(item.key);
        };
        
        const img = document.createElement("img");
        const isLegacy = (item.val instanceof Blob) || (item.val instanceof File);
        const displayBlob = isLegacy ? item.val : (item.val.thumb || item.val.full);
        img.src = URL.createObjectURL(displayBlob);
        
        const checkIndicator = Utils.createElement("div", "check-indicator", "✓");
        const delBtn = Utils.createElement("button", "delete-wallpaper-btn", "×");
        
        delBtn.onclick = async (e) => {
          e.stopPropagation();
          if(confirm("确定删除这张壁纸吗？")) {
            await this.delete(item.key);
            this.renderGallery(); 
          }
        };
        
        div.appendChild(img);
        div.appendChild(checkIndicator);
        div.appendChild(delBtn);
        container.appendChild(div);
      });
    });
  },

  async initBackground() {
    const bgBack = document.getElementById("bg-back");
    const bgFront = document.getElementById("bg-front");
    
    if (bgBack && bgFront) {
      let ticking = false;
      document.addEventListener('mousemove', (e) => {
        if (!ticking) {
          window.requestAnimationFrame(() => {
            const moveX = (window.innerWidth / 2 - e.clientX) / 80;
            const moveY = (window.innerHeight / 2 - e.clientY) / 80;
            const style = `scale(1.05) translate(${moveX}px, ${moveY}px)`;
            bgBack.style.transform = style;
            bgFront.style.transform = style;
            ticking = false;
          });
          ticking = true;
        }
      });
    }

    let wallpaperData = null;
    try {
      const res = await this.loadRandom();
      if (res) wallpaperData = res.data;
    } catch (err) { console.error(err); }
    
    if (wallpaperData) {
      const isLegacy = (wallpaperData instanceof Blob) || (wallpaperData instanceof File);
      const fullBlob = isLegacy ? wallpaperData : wallpaperData.full;
      const thumbBlob = isLegacy ? null : wallpaperData.thumb;
      const fullUrl = URL.createObjectURL(fullBlob);
      
      if (thumbBlob && bgBack) {
        const thumbUrl = URL.createObjectURL(thumbBlob);
        bgBack.style.backgroundImage = `url(${thumbUrl})`; 
        bgBack.style.filter = "blur(20px)"; 
      }
      
      if(bgFront) {
        bgFront.style.opacity = 0;
        const img = new Image(); 
        img.src = fullUrl;
        img.onload = () => {
          if(bgBack) { bgBack.style.backgroundImage = `url(${fullUrl})`; bgBack.style.filter = "none"; }
          bgFront.style.backgroundImage = `url(${fullUrl})`; 
          bgFront.style.opacity = 1; 
          if(thumbBlob && bgBack) URL.revokeObjectURL(bgBack.style.backgroundImage); 
        };
      }
    } else if(bgFront) { 
      bgFront.style.backgroundColor = "#121212"; 
    }
  }
};

// ========== 模块 2: UI 功能 ==========
const UIManager = {
// 在 UIManager 对象内部替换 renderSpeedDial 函数
  renderSpeedDial() {
    const container = document.getElementById("speed-dial");
    if(!container) return;
    
    this.getBookmarks((list) => {
      container.innerHTML = ""; 
      if (!list.length) return;
      
      const fragment = document.createDocumentFragment();
      list.forEach((b, index) => {
        const item = document.createElement("a");
        item.className = "speed-dial-item";
        item.href = b.url;
        item.target = "_self"; // 默认在当前页打开
        item.setAttribute("data-title", b.title || "无标题");
        item.draggable = true;
        item.dataset.index = index;

        // --- 新增：删除按钮逻辑开始 ---
        const deleteBtn = Utils.createElement("div", "speed-dial-delete-btn", "×");
        deleteBtn.title = "删除此书签";
        
        deleteBtn.onclick = (e) => {
            e.stopPropagation(); 
            e.preventDefault();
            
            // === 修改处：直接删除，不再询问 ===
            const newList = list.filter(item => item.id !== b.id);
            this.setBookmarks(newList, () => {
                this.renderSpeedDial(); 
                this.renderSettingsList(); 
            });
        };
        item.appendChild(deleteBtn);
        // --- 新增：删除按钮逻辑结束 ---

        const iconImg = document.createElement("img");
        if (b.iconData) {
          iconImg.src = b.iconData;
        } else {
          iconImg.src = Utils.getFaviconUrl(b.url);
          iconImg.onerror = () => { iconImg.style.display = 'none'; };
        }
        iconImg.draggable = false; // 防止拖拽图片本身
        
        item.appendChild(iconImg);
        this.addDragEvents(item);
        fragment.appendChild(item);
      });
      container.appendChild(fragment);
    });
  },

  addDragEvents(item) {
    item.addEventListener('dragstart', (e) => { 
        state.dragSrcIndex = Number(item.dataset.index); 
        item.classList.add('is-dragging'); 
        e.dataTransfer.effectAllowed = 'move'; 
    });
    item.addEventListener('dragend', () => { 
        item.classList.remove('is-dragging'); 
        document.querySelectorAll('.speed-dial-item').forEach(el => el.classList.remove('drag-over')); 
    });
    item.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; return false; });
    item.addEventListener('dragenter', (e) => { 
        const target = e.target.closest('.speed-dial-item'); 
        if (target && Number(target.dataset.index) !== state.dragSrcIndex) target.classList.add('drag-over'); 
    });
    item.addEventListener('dragleave', (e) => { 
        const target = e.target.closest('.speed-dial-item'); 
        if (target) target.classList.remove('drag-over'); 
    });
    item.addEventListener('drop', (e) => { 
        e.stopPropagation(); 
        const targetItem = e.target.closest('.speed-dial-item'); 
        if (state.dragSrcIndex !== null && targetItem) { 
            const dragDestIndex = Number(targetItem.dataset.index); 
            if (state.dragSrcIndex !== dragDestIndex) this.reorderBookmarks(state.dragSrcIndex, dragDestIndex); 
        } 
        return false; 
    });
  },

  reorderBookmarks(fromIndex, toIndex) {
    this.getBookmarks((list) => { 
        const newList = [...list]; 
        const [movedItem] = newList.splice(fromIndex, 1); 
        newList.splice(toIndex, 0, movedItem); 
        this.setBookmarks(newList, () => { 
            this.renderSpeedDial(); 
            this.renderSettingsList(); 
        }); 
    });
  },

  getBookmarks(cb) { 
      chrome.storage.local.get([CONFIG.STORAGE_KEYS.BOOKMARKS], (res) => cb(res[CONFIG.STORAGE_KEYS.BOOKMARKS] || [])); 
  },
  
  setBookmarks(list, cb) { 
      chrome.storage.local.set({ [CONFIG.STORAGE_KEYS.BOOKMARKS]: list }, cb); 
  },

  applyStyles() {
    const size = localStorage.getItem("sd_size") || CONFIG.DEFAULT_LAYOUT.size; 
    const gapX = localStorage.getItem("sd_gap_x") || CONFIG.DEFAULT_LAYOUT.gapX; 
    const gapY = localStorage.getItem("sd_gap_y") || CONFIG.DEFAULT_LAYOUT.gapY;
    
    const container = document.getElementById("speed-dial");
    if (container) { 
        container.style.setProperty("--icon-size", size + "px"); 
        container.style.setProperty("--icon-gap-x", gapX + "px"); 
        container.style.setProperty("--icon-gap-y", gapY + "px"); 
    }
    
    const elSize = document.getElementById("setting-icon-size");
    if(elSize) { 
        elSize.value = size; 
        document.getElementById("val-icon-size").textContent = size + "px"; 
        document.getElementById("setting-gap-x").value = gapX; 
        document.getElementById("val-gap-x").textContent = gapX + "px"; 
        document.getElementById("setting-gap-y").value = gapY; 
        document.getElementById("val-gap-y").textContent = gapY + "px"; 
    }
  },

  initTheme() {
      const colorInput = document.getElementById("setting-theme-color");
      const savedColor = localStorage.getItem(CONFIG.STORAGE_KEYS.THEME_COLOR) || "#a8c0ff";
      document.documentElement.style.setProperty("--accent-color", savedColor);
      if (colorInput) {
          colorInput.value = savedColor;
          colorInput.addEventListener("input", (e) => {
              const val = e.target.value;
              document.documentElement.style.setProperty("--accent-color", val);
              localStorage.setItem(CONFIG.STORAGE_KEYS.THEME_COLOR, val);
          });
      }
  },

  initShortcuts() {
      document.addEventListener("keydown", (e) => {
          if (e.key === "/" && document.activeElement.tagName !== "INPUT" && document.activeElement.tagName !== "TEXTAREA") {
              e.preventDefault();
              const searchInput = document.getElementById("search-input");
              if (searchInput) searchInput.focus();
          }
          if (e.key === "Escape") {
              const modal = document.getElementById("settings-modal");
              const searchInput = document.getElementById("search-input");
              if (modal && modal.style.display !== "none") {
                  document.getElementById("close-settings-btn").click();
              } else if (document.activeElement === searchInput) {
                  searchInput.blur();
              }
          }
      });
  },

  renderSettingsList() {
    const container = document.getElementById("settings-bookmarks-list"); 
    if(!container) return;
    
    this.getBookmarks((list) => {
      container.innerHTML = "";
      if (!list.length) { 
          container.innerHTML = "<div style='color:#777;text-align:center;font-size:12px;'>列表为空</div>"; 
          return; 
      }
      list.forEach((b) => {
        const row = document.createElement("div"); 
        row.className = "setting-bookmark-row"; 
        row.style.alignItems = "center";
        
        const left = document.createElement("div"); 
        left.style.cssText = "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;display:flex;align-items:center;";
        
        const iconPreview = document.createElement("img"); 
        iconPreview.src = b.iconData || Utils.getFaviconUrl(b.url); 
        iconPreview.style.cssText = "width:24px;height:24px;margin-right:10px;border-radius:4px;object-fit:contain;background:rgba(255,255,255,0.1);";
        
        const link = document.createElement("a"); 
        link.href = b.url; 
        link.target = "_blank"; 
        link.textContent = b.title || b.url; 
        
        left.appendChild(iconPreview); 
        left.appendChild(link);
        
        const editBtn = Utils.createElement("button", "btn-mini", "✎ 编辑");
        editBtn.onclick = () => this.startEditBookmark(b);
        
        const delBtn = Utils.createElement("button", "btn-mini btn-delete", "删");
        delBtn.onclick = () => { 
            if(confirm("确定删除吗？")) { 
                const newList = list.filter(item => item.id !== b.id); 
                this.setBookmarks(newList, () => { 
                    this.renderSettingsList(); 
                    this.renderSpeedDial(); 
                    if(state.currentEditingId === b.id) this.resetForm(); 
                }); 
            } 
        };
        
        row.appendChild(left); 
        row.appendChild(editBtn); 
        row.appendChild(delBtn); 
        container.appendChild(row);
      });
    });
  },

  startEditBookmark(item) { 
      state.currentEditingId = item.id; 
      state.tempUploadedIconData = item.iconData || null; 
      const titleInput = document.getElementById("bookmark-title-input"); 
      const urlInput = document.getElementById("bookmark-url-input"); 
      const addBtn = document.getElementById("add-bookmark-btn"); 
      const cancelBtn = document.getElementById("cancel-edit-btn"); 
      if(titleInput) titleInput.value = item.title; 
      if(urlInput) urlInput.value = item.url; 
      if(addBtn) addBtn.textContent = "保存修改"; 
      if(cancelBtn) cancelBtn.style.display = "block"; 
      this.updateUploadPreview(state.tempUploadedIconData || Utils.getFaviconUrl(item.url)); 
  },

  resetForm() { 
      state.currentEditingId = null; 
      state.tempUploadedIconData = null; 
      const t = document.getElementById("bookmark-title-input"); if(t) t.value = ""; 
      const u = document.getElementById("bookmark-url-input"); if(u) u.value = ""; 
      const f = document.getElementById("bookmark-icon-file"); if(f) f.value = ""; 
      const addBtn = document.getElementById("add-bookmark-btn"); 
      const cancelBtn = document.getElementById("cancel-edit-btn"); 
      if(addBtn) addBtn.textContent = "添加书签"; 
      if(cancelBtn) cancelBtn.style.display = "none"; 
      this.updateUploadPreview(null); 
  },

  updateUploadPreview(src) { 
      const previewImg = document.getElementById("upload-preview"); 
      const uploadLabel = document.getElementById("icon-upload-label"); 
      const uploadPlaceholder = document.getElementById("upload-placeholder-content"); 
      const clearBtn = document.getElementById("icon-clear-btn"); 
      if (src) { 
          if(previewImg) { previewImg.src = src; previewImg.style.display = "block"; } 
          if(uploadPlaceholder) uploadPlaceholder.style.display = "none"; 
          if(uploadLabel) uploadLabel.classList.add("has-file"); 
          if(clearBtn) clearBtn.style.display = "flex"; 
      } else { 
          if(previewImg) { previewImg.src = ""; previewImg.style.display = "none"; } 
          if(uploadPlaceholder) uploadPlaceholder.style.display = "flex"; 
          if(uploadLabel) uploadLabel.classList.remove("has-file"); 
          if(clearBtn) clearBtn.style.display = "none"; 
      } 
  }
};

// ========== 模块 3: 时钟与天气 ==========
const WidgetManager = {
  initClock() {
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
      if(greetingEl) greetingEl.textContent = WidgetManager.getGreetingText(h);
    }
    update(); setInterval(update, 1000);
  },

  getGreetingText(hours) {
    if (hours < 6) return "夜深了，世界很安静 🌙";
    if (hours < 9) return "早安，今天也要加油 ☀️";
    if (hours < 12) return "上午好，保持专注 💪";
    if (hours < 14) return "中午好，记得小憩片刻 🍱";
    if (hours < 18) return "下午好，喝杯茶提提神 ☕";
    if (hours < 23) return "晚上好，享受自由时光 📺";
    return "夜深了，早点休息 🌙";
  },

  initWeather() {
    const weatherEl = document.getElementById("weather"); if(!weatherEl) return;
    const cacheRaw = localStorage.getItem(CONFIG.STORAGE_KEYS.WEATHER_CACHE);
    const EXPIRE = 30 * 60 * 1000;
    
    let hasCache = false;
    if (cacheRaw) {
      try { 
          const cache = JSON.parse(cacheRaw); 
          this.renderWeatherUI(cache.data); 
          hasCache = true; 
          if (Date.now() - cache.timestamp < EXPIRE) return; 
      } catch (e) { console.error(e); }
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
          const { temperature, weathercode } = wData.current_weather; const { desc, icon } = this.getWeatherInfo(weathercode);
          const forecast = [];
          if (wData.daily) {
            for(let i=0; i<3; i++) {
               const code = wData.daily.weathercode[i]; const max = Math.round(wData.daily.temperature_2m_max[i]); const min = Math.round(wData.daily.temperature_2m_min[i]); const info = this.getWeatherInfo(code);
               let dayName = "今天"; if(i===1) dayName = "明天"; if(i===2) dayName = "后天";
               forecast.push({ day: dayName, icon: info.icon, max, min });
            }
          }
          const weatherData = { icon, locationName, desc, temperature, forecast }; 
          this.renderWeatherUI(weatherData); 
          localStorage.setItem(CONFIG.STORAGE_KEYS.WEATHER_CACHE, JSON.stringify({ timestamp: Date.now(), data: weatherData }));
        }
      } catch (e) { if (!hasCache) weatherEl.textContent = "天气获取失败"; }
    }, () => { if (!hasCache) weatherEl.textContent = "需定位权限"; });
  },

  renderWeatherUI(data) {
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
  },

  getWeatherInfo(code) {
    let r = { desc: "未知", icon: "🌤️" }; if (code === 0) r = { desc: "晴", icon: "☀️" }; else if ([1,2,3].includes(code)) r = { desc: "多云", icon: "⛅" }; else if ([45,48].includes(code)) r = { desc: "雾", icon: "🌫️" }; else if ([51,53,55,61,63,65].includes(code)) r = { desc: "雨", icon: "🌧️" }; else if ([71,73,75].includes(code)) r = { desc: "雪", icon: "🌨️" }; else if ([80,81,82,95,96,99].includes(code)) r = { desc: "雷雨", icon: "⛈️" }; return r;
  }
};

// ========== 模块 4: 搜索 (Search) - 全面升级 ==========
const SearchManager = {
  currentUrl: "",

  // 获取引擎列表 (合并默认和自定义)
  getEngines(cb) {
    chrome.storage.local.get([CONFIG.STORAGE_KEYS.CUSTOM_ENGINES], (res) => {
        const custom = res[CONFIG.STORAGE_KEYS.CUSTOM_ENGINES] || [];
        cb([...DEFAULT_ENGINES, ...custom]);
    });
  },

  // 获取当前激活的引擎
  getActiveEngine(cb) {
    chrome.storage.local.get([CONFIG.STORAGE_KEYS.SEARCH_ENGINE_URL], (res) => {
        const url = res[CONFIG.STORAGE_KEYS.SEARCH_ENGINE_URL];
        if (url) {
            this.currentUrl = url;
            cb(url);
        } else {
            // 默认选中 Bing
            this.currentUrl = DEFAULT_ENGINES[0].url;
            cb(DEFAULT_ENGINES[0].url);
        }
    });
  },

  setActiveEngine(url) {
      this.currentUrl = url;
      chrome.storage.local.set({ [CONFIG.STORAGE_KEYS.SEARCH_ENGINE_URL]: url });
      // 更新图标
      const iconImg = document.getElementById("search-engine-icon"); 
      const i = Utils.getFaviconUrl(url); 
      if(i && iconImg) iconImg.src = i;
  },

  addCustomEngine(name, url, cb) {
      chrome.storage.local.get([CONFIG.STORAGE_KEYS.CUSTOM_ENGINES], (res) => {
          const list = res[CONFIG.STORAGE_KEYS.CUSTOM_ENGINES] || [];
          list.push({ name, url });
          chrome.storage.local.set({ [CONFIG.STORAGE_KEYS.CUSTOM_ENGINES]: list }, cb);
      });
  },

  removeCustomEngine(url, cb) {
      chrome.storage.local.get([CONFIG.STORAGE_KEYS.CUSTOM_ENGINES], (res) => {
          const list = res[CONFIG.STORAGE_KEYS.CUSTOM_ENGINES] || [];
          const newList = list.filter(e => e.url !== url);
          
          // 如果删除了当前正在使用的，重置为 Bing
          if (this.currentUrl === url) {
              this.setActiveEngine(DEFAULT_ENGINES[0].url);
          }
          
          chrome.storage.local.set({ [CONFIG.STORAGE_KEYS.CUSTOM_ENGINES]: newList }, cb);
      });
  },

  init() {
    const input = document.getElementById("search-input"); 
    const btn = document.getElementById("search-btn"); 
    const iconImg = document.getElementById("search-engine-icon"); 
    const listEl = document.getElementById("search-engine-list"); 
    const iconWrapper = document.querySelector(".search-engine-wrapper");
    const searchBox = document.querySelector(".search-box"); // 获取容器，用于样式控制
    
    if(!input) return;

    // 1. 初始化当前引擎图标
    this.getActiveEngine((url) => {
        const i = Utils.getFaviconUrl(url); 
        if(i && iconImg) iconImg.src = i; 
    });

    // 2. 渲染下拉菜单
    const renderDropdown = () => {
        if(!listEl) return;
        listEl.innerHTML = "";
        this.getEngines((engines) => {
            engines.forEach((engine) => {
                const li = document.createElement("li"); 
                const domain = new URL(engine.url).hostname; 
                const favicon = `https://www.google.com/s2/favicons?sz=64&domain_url=${domain}`; 
                li.innerHTML = `<img src="${favicon}"/> ${engine.name}`; 
                li.onclick = (e) => { 
                    e.stopPropagation(); 
                    this.setActiveEngine(engine.url); 
                    closeDropdown(); 
                    input.focus();
                }; 
                listEl.appendChild(li);
            });
        });
    };

    // 3. 下拉菜单控制 (修复跳动问题)
    function closeDropdown() {
        if(listEl) listEl.style.display = "none";
        if(searchBox) searchBox.classList.remove("dropdown-open"); // 移除强制展开类
    }

    function toggleDropdown() {
        if(!listEl) return;
        const isHidden = listEl.style.display === "none";
        if (isHidden) {
            renderDropdown(); // 每次打开重新渲染，确保列表最新
            listEl.style.display = "block";
            if(searchBox) searchBox.classList.add("dropdown-open"); // 添加强制展开类
        } else {
            closeDropdown();
        }
    }
    
    // 点击图标切换
    if(iconWrapper) iconWrapper.addEventListener("click", (e) => { 
        e.stopPropagation(); 
        toggleDropdown();
    });
    
    // 点击页面任何地方，只有不在 search-box-wrapper 内部才关闭
    document.addEventListener("click", (e) => { 
        // 关键修复：检查点击目标是否在 search-box-wrapper 内部
        const wrapper = document.querySelector('.search-box-wrapper');
        if (wrapper && !wrapper.contains(e.target)) {
            closeDropdown();
        }
    });

    // 4. 执行搜索
    const doSearch = () => { 
        const txt = input.value.trim(); 
        if (!txt) return; 
        
        let targetUrl = ""; 
        if (/^(https?:\/\/)?[\w-]+\.[\w.-]+/.test(txt) && !txt.includes(" ")) { 
            targetUrl = /^https?:\/\//i.test(txt) ? txt : "https://" + txt; 
        } else { 
            targetUrl = this.currentUrl + encodeURIComponent(txt); 
        } 
        chrome.tabs.update(undefined, { url: targetUrl }); 
    };
    
    if(btn) btn.addEventListener("click", doSearch); 
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") doSearch(); });
  },
  
  // 渲染设置页面列表
  renderSettings() {
      const container = document.getElementById("settings-engine-list");
      if(!container) return;
      
      this.getEngines((engines) => {
          container.innerHTML = "";
          engines.forEach(engine => {
              const isDefault = DEFAULT_ENGINES.some(d => d.url === engine.url);
              const isActive = this.currentUrl === engine.url;
              
              const row = document.createElement("div");
              row.className = "engine-row";
              
              const info = document.createElement("div");
              info.className = "engine-info";
              const icon = document.createElement("img");
              icon.className = "engine-icon";
              icon.src = Utils.getFaviconUrl(engine.url);
              
              const nameDiv = document.createElement("div");
              nameDiv.innerHTML = `<div class="engine-name">${engine.name}</div><div class="engine-url">${engine.url}</div>`;
              
              info.appendChild(icon);
              info.appendChild(nameDiv);
              
              const actions = document.createElement("div");
              actions.className = "engine-actions";
              
              if (isActive) {
                  const badge = Utils.createElement("span", "badge-active", "当前使用");
                  actions.appendChild(badge);
              } else {
                  const setBtn = Utils.createElement("button", "btn-set-active", "设为默认");
                  setBtn.onclick = () => {
                      this.setActiveEngine(engine.url);
                      this.renderSettings(); // 重新渲染刷新状态
                  };
                  actions.appendChild(setBtn);
              }
              
              if (!isDefault) {
                  const delBtn = Utils.createElement("button", "btn-mini btn-delete", "删");
                  delBtn.onclick = () => {
                      if(confirm(`确定删除 ${engine.name} 吗?`)) {
                          this.removeCustomEngine(engine.url, () => this.renderSettings());
                      }
                  };
                  actions.appendChild(delBtn);
              }
              
              row.appendChild(info);
              row.appendChild(actions);
              container.appendChild(row);
          });
      });
  }
};

// ========== 主程序入口 ==========
function initSettingsModal() {
  const modal = document.getElementById("settings-modal");
  const openBtn = document.getElementById("open-options");
  const closeBtn = document.getElementById("close-settings-btn");
  if (!modal || !openBtn || !closeBtn) return;
  
  const wallpaperInput = document.getElementById("wallpaper-input");
  const addBtn = document.getElementById("add-bookmark-btn");
  const cancelBtn = document.getElementById("cancel-edit-btn");
  const toggleEdgeBtn = document.getElementById("toggle-edge-bookmarks");
  const clearBtn = document.getElementById("icon-clear-btn");
  const pasteBtn = document.getElementById("icon-paste-btn");
  
  // 搜索引擎添加按钮
  const addEngineBtn = document.getElementById("add-engine-btn");

  const bindSlider = (id, key, cssVar, displayId) => {
    const el = document.getElementById(id);
    if(el) {
        el.addEventListener("input", (e) => {
            const val = e.target.value; 
            localStorage.setItem(key, val);
            document.getElementById(displayId).textContent = val + "px";
            document.getElementById("speed-dial").style.setProperty(cssVar, val + "px");
        });
    }
  };
  bindSlider("setting-icon-size", "sd_size", "--icon-size", "val-icon-size");
  bindSlider("setting-gap-x", "sd_gap_x", "--icon-gap-x", "val-gap-x");
  bindSlider("setting-gap-y", "sd_gap_y", "--icon-gap-y", "val-gap-y");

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

  openBtn.addEventListener("click", () => {
    modal.style.display = "flex"; requestAnimationFrame(() => modal.classList.add("show"));
    UIManager.renderSettingsList(); 
    WallpaperManager.renderGallery(); 
    SearchManager.renderSettings(); // 渲染搜索引擎设置
    UIManager.applyStyles(); 
    UIManager.resetForm();
  });
  
  function closeModal() { modal.classList.remove("show"); setTimeout(() => { modal.style.display = "none"; UIManager.resetForm(); }, 300); }
  closeBtn.addEventListener("click", closeModal);
  modal.addEventListener("click", (e) => { if (e.target === modal) closeModal(); });

  if(addBtn) {
      addBtn.addEventListener("click", () => {
          const titleInput = document.getElementById("bookmark-title-input"); 
          const urlInput = document.getElementById("bookmark-url-input"); 
          if(!titleInput || !urlInput) return; 
          const rawUrl = Utils.normalizeUrl(urlInput.value); 
          if (!rawUrl) { alert("请输入有效网址"); return; } 
          const title = titleInput.value.trim() || rawUrl; 
          
          UIManager.getBookmarks((list) => { 
              if (state.currentEditingId) { 
                  const newList = list.map(item => { 
                      if (item.id === state.currentEditingId) { 
                          return { ...item, title: title, url: rawUrl, iconData: state.tempUploadedIconData }; 
                      } 
                      return item; 
                  }); 
                  UIManager.setBookmarks(newList, () => { UIManager.renderSettingsList(); UIManager.renderSpeedDial(); UIManager.resetForm(); }); 
              } else { 
                  const newItem = { id: Date.now().toString(), title, url: rawUrl, iconData: state.tempUploadedIconData }; 
                  UIManager.setBookmarks([...list, newItem], () => { UIManager.renderSettingsList(); UIManager.renderSpeedDial(); UIManager.resetForm(); }); 
              } 
          });
      });
  }
  
  // 添加自定义搜索引擎逻辑
  if (addEngineBtn) {
      addEngineBtn.addEventListener("click", () => {
          const nameInput = document.getElementById("engine-name-input");
          const urlInput = document.getElementById("engine-url-input");
          const name = nameInput.value.trim();
          let url = urlInput.value.trim();
          
          if (!name || !url) { alert("请填写名称和网址"); return; }
          if (!url.includes("://")) url = "https://" + url;
          
          SearchManager.addCustomEngine(name, url, () => {
              nameInput.value = "";
              urlInput.value = "";
              SearchManager.renderSettings();
              alert("添加成功");
          });
      });
  }
  
  if(cancelBtn) cancelBtn.addEventListener("click", () => UIManager.resetForm());

  const fileInput = document.getElementById("bookmark-icon-file");
  if(fileInput) {
    fileInput.addEventListener("change", async (e) => {
      const file = e.target.files[0];
      if (file) { state.tempUploadedIconData = await Utils.compressIcon(file); UIManager.updateUploadPreview(state.tempUploadedIconData); }
    });
  }
  if(clearBtn) clearBtn.addEventListener("click", () => { state.tempUploadedIconData = null; if(fileInput) fileInput.value = ""; UIManager.updateUploadPreview(null); });
  if(pasteBtn) {
    pasteBtn.addEventListener("click", async () => {
      try {
        const items = await navigator.clipboard.read();
        for (const item of items) {
          const imageTypes = item.types.filter(type => type.startsWith('image/'));
          if (imageTypes.length > 0) { const blob = await item.getType(imageTypes[0]); state.tempUploadedIconData = await Utils.compressIcon(blob); UIManager.updateUploadPreview(state.tempUploadedIconData); return; }
        }
        alert("剪贴板里没有图片");
      } catch (err) { console.error(err); alert("无法读取剪贴板，请使用 Ctrl+V 或确保已授权"); }
    });
  }
  document.addEventListener("paste", async (e) => {
    if (modal.style.display === "none") return;
    const items = e.clipboardData.items;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.indexOf("image") !== -1) {
        const file = items[i].getAsFile(); state.tempUploadedIconData = await Utils.compressIcon(file); UIManager.updateUploadPreview(state.tempUploadedIconData); e.preventDefault(); break;
      }
    }
  });

  if(wallpaperInput) {
    wallpaperInput.addEventListener("change", async () => {
      const file = wallpaperInput.files[0]; if (!file) return;
      if (file.size > 15 * 1024 * 1024) { alert("图片过大 (>15MB)"); return; }
      try { 
          await WallpaperManager.saveBlob(file); 
          
          // === 修改处：去掉了 alert("壁纸添加成功！"); ===
          
          WallpaperManager.renderGallery(); 
          const all = await WallpaperManager.getAll(); 
          if(all.length === 1) WallpaperManager.initBackground(); 
      } catch (e) { alert("保存失败: " + e.message); } 
      wallpaperInput.value = "";
    });
  }

  if(toggleEdgeBtn) {
      toggleEdgeBtn.addEventListener("click", () => {
          const container = document.getElementById("edge-bookmarks-container");
          if (container.style.display === "none") { container.style.display = "block"; toggleEdgeBtn.textContent = "隐藏 Edge 书签"; loadEdgeBookmarks(container); } 
          else { container.style.display = "none"; toggleEdgeBtn.textContent = "展开 Edge 书签树"; }
      });
  }
  
  const exportBtn = document.getElementById("export-btn");
  const importInput = document.getElementById("import-file-input");
  const importTrigger = document.getElementById("import-btn-trigger");
  
  if(exportBtn) {
    exportBtn.addEventListener("click", () => {
      const data = { 
          bookmarks: JSON.parse(localStorage.getItem(CONFIG.STORAGE_KEYS.BOOKMARKS) || "[]"), 
          customEngines: JSON.parse(localStorage.getItem(CONFIG.STORAGE_KEYS.CUSTOM_ENGINES) || "[]"), // 导出引擎
          activeEngine: localStorage.getItem(CONFIG.STORAGE_KEYS.SEARCH_ENGINE_URL),
          themeColor: localStorage.getItem(CONFIG.STORAGE_KEYS.THEME_COLOR) || "#a8c0ff",
          exportedAt: Date.now() 
      };
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }); 
      const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = `newtab-config-${new Date().toISOString().slice(0,10)}.json`; a.click();
    });
  }
  if(importTrigger && importInput) {
      importTrigger.addEventListener("click", () => importInput.click());
      importInput.addEventListener("change", (e) => {
          const file = e.target.files[0]; if (!file) return; 
          const reader = new FileReader();
          reader.onload = (ev) => {
              try {
                  const data = JSON.parse(ev.target.result); 
                  if (data.bookmarks) localStorage.setItem(CONFIG.STORAGE_KEYS.BOOKMARKS, JSON.stringify(data.bookmarks)); 
                  if (data.customEngines) localStorage.setItem(CONFIG.STORAGE_KEYS.CUSTOM_ENGINES, JSON.stringify(data.customEngines));
                  if (data.activeEngine) localStorage.setItem(CONFIG.STORAGE_KEYS.SEARCH_ENGINE_URL, data.activeEngine);
                  if (data.themeColor) localStorage.setItem(CONFIG.STORAGE_KEYS.THEME_COLOR, data.themeColor);
                  
                  chrome.storage.local.set({ [CONFIG.STORAGE_KEYS.BOOKMARKS]: data.bookmarks }, () => { 
                      alert("导入成功，页面将刷新"); location.reload(); 
                  });
              } catch (err) { alert("文件格式错误"); }
          }; 
          reader.readAsText(file); importInput.value = "";
      });
  }
}

function loadEdgeBookmarks(container) {
  chrome.bookmarks.getTree((tree) => {
    container.innerHTML = "";
    if (!tree[0].children.length) { container.textContent = "无书签"; return; }
    
    function renderNode(node, parent) {
      if (node.url) {
        const div = document.createElement("div"); div.className = "edge-item"; div.style.cssText = "display:flex;justify-content:space-between;padding:4px 0;";
        div.innerHTML = `<span style="color:#ccc;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-right:10px;">${node.title||node.url}</span>`;
        const btn = document.createElement("button"); btn.className = "secondary-btn"; btn.textContent = "+";
        btn.onclick = () => {
          UIManager.resetForm();
          const t = document.getElementById("bookmark-title-input"); if(t) t.value = node.title;
          const u = document.getElementById("bookmark-url-input"); if(u) u.value = node.url;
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

document.addEventListener("DOMContentLoaded", () => {
  WallpaperManager.initBackground();
  WidgetManager.initClock();
  WidgetManager.initWeather();
  SearchManager.init();
  UIManager.applyStyles();
  UIManager.initTheme(); 
  UIManager.initShortcuts(); 
  UIManager.renderSpeedDial();
  initSettingsModal();
});