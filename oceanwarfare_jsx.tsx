import React, { useEffect, useMemo, useRef, useState } from 'react';

const STORAGE_KEYS = {
  players: 'raz_bagha_players_v1',
  session: 'raz_bagha_session_v1',
  rememberedLogin: 'raz_bagha_remembered_login_v1',
  feedback: 'raz_bagha_feedback_v1',
  customItems: 'raz_bagha_custom_items_v1',
  priceOverrides: 'raz_bagha_price_overrides_v1',
  cloudConfig: 'raz_bagha_cloud_config_v1',
};

const BASE_BUILDINGS = [
  { id: 'harbor', name: 'اسکله فرماندهی', level: 1, baseAtk: 10, baseDef: 15, costs: { coins: 100, wood: 80, iron: 40, energy: 20 } },
  { id: 'shipyard', name: 'کارخانه وسایل جنگی', level: 1, baseAtk: 20, baseDef: 10, costs: { coins: 140, wood: 90, iron: 80, energy: 35 } },
  { id: 'fort', name: 'دژ ساحلی', level: 1, baseAtk: 5, baseDef: 30, costs: { coins: 120, wood: 110, iron: 70, energy: 25 } },
  { id: 'farm', name: 'مزرعه و پالایشگاه', level: 1, baseAtk: 0, baseDef: 5, costs: { coins: 90, wood: 70, iron: 30, energy: 30 } },
];

const BASE_ITEMS = [
  { id: 'patrol_boat', name: 'قایق گشتی', desc: 'سریع و مناسب شناسایی', atk: 18, def: 12, costs: { coins: 80, wood: 0, iron: 20, energy: 15 } },
  { id: 'torpedo_sub', name: 'زیردریایی اژدرافکن', desc: 'ضربه سنگین به ناوگان دشمن', atk: 42, def: 20, costs: { coins: 180, wood: 0, iron: 60, energy: 45 } },
  { id: 'shield_cruiser', name: 'رزم‌ناو سپردار', desc: 'مقاومت بالا در دفاع', atk: 24, def: 55, costs: { coins: 210, wood: 0, iron: 85, energy: 40 } },
];

const ENEMY_TARGETS = [
  { id: 't1', name: 'جزیره مرجانی', type: 'جزیره', power: 90, reward: { coins: 180, wood: 120, iron: 70, energy: 50 } },
  { id: 't2', name: 'بندر آهنین', type: 'شهر', power: 210, reward: { coins: 340, wood: 200, iron: 160, energy: 95 } },
  { id: 't3', name: 'قلعه طوفان', type: 'جزیره', power: 380, reward: { coins: 580, wood: 320, iron: 290, energy: 160 } },
];

function createPlayerCode() {
  return 'RB-' + Math.random().toString(36).slice(2, 7).toUpperCase();
}

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

function getEnvCloudConfig() {
  try {
    const env = typeof import.meta !== 'undefined' ? import.meta.env : {};
    return {
      url: env?.VITE_SUPABASE_URL || '',
      anonKey: env?.VITE_SUPABASE_ANON_KEY || '',
      table: env?.VITE_SUPABASE_TABLE || 'raz_bagha_state',
      roomId: env?.VITE_SUPABASE_ROOM_ID || 'main_world',
    };
  } catch {
    return { url: '', anonKey: '', table: 'raz_bagha_state', roomId: 'main_world' };
  }
}

const cloudStore = {
  isConfigured(cfg) {
    return Boolean(cfg?.url && cfg?.anonKey);
  },
  async pullWorld(cfg) {
    if (!this.isConfigured(cfg)) return null;
    const baseUrl = cfg.url.replace(/\/+$/, '');
    const table = cfg.table || 'raz_bagha_state';
    const roomId = encodeURIComponent(cfg.roomId || 'main_world');
    const endpoint = `${baseUrl}/rest/v1/${table}?id=eq.${roomId}&select=payload,updated_at`;
    const res = await fetch(endpoint, {
      headers: {
        apikey: cfg.anonKey,
        Authorization: `Bearer ${cfg.anonKey}`,
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const rows = await res.json();
    return rows?.[0]?.payload || null;
  },
  async pushWorld(cfg, payload) {
    if (!this.isConfigured(cfg)) return false;
    const baseUrl = cfg.url.replace(/\/+$/, '');
    const table = cfg.table || 'raz_bagha_state';
    const roomId = cfg.roomId || 'main_world';
    const endpoint = `${baseUrl}/rest/v1/${table}?on_conflict=id`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        apikey: cfg.anonKey,
        Authorization: `Bearer ${cfg.anonKey}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify([
        {
          id: roomId,
          payload,
          updated_at: new Date().toISOString(),
        },
      ]),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return true;
  },
};

function createInitialPlayer({ commander, islandName, password, playerCode }) {
  return {
    playerCode: playerCode || createPlayerCode(),
    commander,
    islandName,
    password,
    banned: false,
    avatar: '',
    resources: { coins: 500, wood: 350, iron: 200, energy: 150 },
    farmSpeedLevel: 1,
    lastFarmCollectAt: 0,
    buildings: BASE_BUILDINGS.map((b) => ({ ...b })),
    inventory: {
      patrol_boat: { qty: 1, level: 1 },
    },
    friends: [],
    friendRequests: [],
    stats: { wins: 0, losses: 0, battles: 0 },
  };
}

export default function OceanWarfare() {
  const [players, setPlayers] = useState(() => readJson(STORAGE_KEYS.players, {}));
  const [session, setSession] = useState(() => readJson(STORAGE_KEYS.session, null));
  const [feedbacks, setFeedbacks] = useState(() => readJson(STORAGE_KEYS.feedback, []));
  const [customItems, setCustomItems] = useState(() => readJson(STORAGE_KEYS.customItems, []));
  const [priceOverrides, setPriceOverrides] = useState(() => readJson(STORAGE_KEYS.priceOverrides, {}));

  const [cloudConfig, setCloudConfig] = useState(() => {
    const saved = readJson(STORAGE_KEYS.cloudConfig, null);
    const envCfg = getEnvCloudConfig();
    return {
      url: saved?.url || envCfg.url || '',
      anonKey: saved?.anonKey || envCfg.anonKey || '',
      table: saved?.table || envCfg.table || 'raz_bagha_state',
      roomId: saved?.roomId || envCfg.roomId || 'main_world',
    };
  });
  const [cloudStatus, setCloudStatus] = useState('local');
  const skipNextPushRef = useRef(false);

  // Auth UI state
  const [authTab, setAuthTab] = useState('login');
  const [loginIsland, setLoginIsland] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [regCommander, setRegCommander] = useState('');
  const [regIsland, setRegIsland] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(() => {
    const saved = readJson(STORAGE_KEYS.rememberedLogin, null);
    return Boolean(saved?.islandName);
  });
  const [adminUser, setAdminUser] = useState('');
  const [adminPass, setAdminPass] = useState('');
  const [authError, setAuthError] = useState('');

  // In-game navigation & modals
  const [activeTab, setActiveTab] = useState('city');
  const [leaderboardSort, setLeaderboardSort] = useState('wins'); // 'wins' | 'power'
  const [inspectedPlayerCode, setInspectedPlayerCode] = useState(null);
  const [battleBanner, setBattleBanner] = useState(null); // { title, subtitle, outcome }
  const [toast, setToast] = useState(null);
  const [copiedId, setCopiedId] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [friendCodeInput, setFriendCodeInput] = useState('');
  const [coopFriendCode, setCoopFriendCode] = useState('');
  const [feedbackText, setFeedbackText] = useState('');

  // Admin states
  const [playerPanelOpen, setPlayerPanelOpen] = useState(true);
  const [targetCode, setTargetCode] = useState('');
  const [giftDrafts, setGiftDrafts] = useState({
    coins: '0',
    wood: '0',
    iron: '0',
    energy: '0',
    itemId: 'patrol_boat',
    itemQty: '1',
    itemLevel: '1',
  });
  const [newItemDraft, setNewItemDraft] = useState({
    name: '',
    desc: '',
    atk: '25',
    def: '20',
    coins: '120',
    wood: '0',
    iron: '40',
    energy: '25',
  });

  const avatarInputRef = useRef(null);

  const showToast = (msg, type = 'info') => {
    setToast({ msg, type });
  };

  const triggerBattleBanner = (title, subtitle, outcome) => {
    setBattleBanner({ title, subtitle, outcome });
    setTimeout(() => {
      setBattleBanner((prev) => (prev?.title === title ? null : prev));
    }, 2200);
  };

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2800);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (!session || session.role !== 'player') return;
    const id = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, [session]);

  useEffect(() => {
    const keys = Object.keys(players || {});
    if (keys.length === 0) return;
    const next = { ...players };
    let changed = false;
    keys.forEach((key) => {
      if (!next[key]?.playerCode) {
        next[key] = { ...next[key], playerCode: createPlayerCode() };
        changed = true;
      }
    });
    if (changed) {
      setPlayers(next);
    }
  }, [players]);

  useEffect(() => writeJson(STORAGE_KEYS.players, players), [players]);
  useEffect(() => writeJson(STORAGE_KEYS.session, session), [session]);
  useEffect(() => writeJson(STORAGE_KEYS.feedback, feedbacks), [feedbacks]);
  useEffect(() => writeJson(STORAGE_KEYS.customItems, customItems), [customItems]);
  useEffect(() => writeJson(STORAGE_KEYS.priceOverrides, priceOverrides), [priceOverrides]);
  useEffect(() => writeJson(STORAGE_KEYS.cloudConfig, cloudConfig), [cloudConfig]);

  const syncFromCloud = async (silent = false) => {
    if (!cloudStore.isConfigured(cloudConfig)) {
      setCloudStatus('local');
      return;
    }
    try {
      setCloudStatus('syncing');
      const payload = await cloudStore.pullWorld(cloudConfig);
      if (payload) {
        skipNextPushRef.current = true;
        if (payload.players) setPlayers(payload.players);
        if (Array.isArray(payload.feedbacks)) setFeedbacks(payload.feedbacks);
        if (Array.isArray(payload.customItems)) setCustomItems(payload.customItems);
        if (payload.priceOverrides) setPriceOverrides(payload.priceOverrides);
      }
      setCloudStatus('online');
      if (!silent) showToast('همگام‌سازی آنلاین انجام شد.', 'success');
    } catch {
      setCloudStatus('error');
      if (!silent) showToast('خطا در اتصال به سرور آنلاین. حالت محلی فعال است.', 'error');
    }
  };

  useEffect(() => {
    if (!cloudStore.isConfigured(cloudConfig)) {
      setCloudStatus('local');
      return;
    }
    syncFromCloud(true);
    const interval = setInterval(() => syncFromCloud(true), 20000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cloudConfig.url, cloudConfig.anonKey, cloudConfig.table, cloudConfig.roomId]);

  useEffect(() => {
    if (!cloudStore.isConfigured(cloudConfig)) return;
    if (skipNextPushRef.current) {
      skipNextPushRef.current = false;
      return;
    }
    const timer = setTimeout(async () => {
      try {
        setCloudStatus('syncing');
        await cloudStore.pushWorld(cloudConfig, {
          players,
          feedbacks,
          customItems,
          priceOverrides,
        });
        setCloudStatus('online');
      } catch {
        setCloudStatus('error');
      }
    }, 900);
    return () => clearTimeout(timer);
  }, [players, feedbacks, customItems, priceOverrides, cloudConfig]);

  useEffect(() => {
    const saved = readJson(STORAGE_KEYS.rememberedLogin, null);
    if (saved?.islandName) {
      setLoginIsland((prev) => prev || saved.islandName);
      setLoginPassword((prev) => prev || saved.password || '');
    }
  }, [session]);

  const activePlayer = useMemo(() => {
    if (!session || session.role !== 'player' || !session.islandName) return null;
    return players[session.islandName] || null;
  }, [players, session]);

  const allItems = useMemo(() => {
    const merged = [...BASE_ITEMS, ...(customItems || [])];
    return merged.map((item) => ({
      ...item,
      costs: {
        ...item.costs,
        ...(priceOverrides[item.id] || {}),
      },
    }));
  }, [customItems, priceOverrides]);

  const [draftPrices, setDraftPrices] = useState({});
  useEffect(() => {
    const map = {};
    allItems.forEach((item) => {
      map[item.id] = {
        coins: String(item.costs.coins ?? 0),
        wood: String(item.costs.wood ?? 0),
        iron: String(item.costs.iron ?? 0),
        energy: String(item.costs.energy ?? 0),
      };
    });
    setDraftPrices(map);
  }, [allItems]);

  const calcPlayerPower = (p) => {
    if (!p) return { atk: 0, def: 0 };
    let atk = 0;
    let def = 0;
    (p.buildings || []).forEach((b) => {
      atk += (b.baseAtk || 0) * (b.level || 1);
      def += (b.baseDef || 0) * (b.level || 1);
    });
    Object.entries(p.inventory || {}).forEach(([itemId, entry]) => {
      const item = allItems.find((i) => i.id === itemId);
      if (!item) return;
      const qty = entry?.qty || 0;
      const lvl = entry?.level || 1;
      atk += (item.atk || 0) * qty * (1 + (lvl - 1) * 0.25);
      def += (item.def || 0) * qty * (1 + (lvl - 1) * 0.25);
    });
    return { atk: Math.round(atk), def: Math.round(def) };
  };

  const myPower = useMemo(() => calcPlayerPower(activePlayer), [activePlayer, allItems]);
  const playersList = useMemo(() => Object.values(players), [players]);

  const rankedPlayers = useMemo(() => {
    return [...playersList]
      .map((p) => {
        const power = calcPlayerPower(p);
        const totalPower = power.atk + power.def;
        const wins = p.stats?.wins || 0;
        const battles = p.stats?.battles || 0;
        const winRate = battles > 0 ? Math.round((wins / battles) * 100) : 0;
        return { player: p, power, totalPower, wins, winRate };
      })
      .sort((a, b) => {
        if (leaderboardSort === 'power') {
          return b.totalPower - a.totalPower || b.wins - a.wins;
        }
        return b.wins - a.wins || b.totalPower - a.totalPower;
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playersList, leaderboardSort, allItems]);

  const inspectedPlayer = useMemo(() => {
    if (!inspectedPlayerCode) return null;
    return playersList.find((p) => p.playerCode === inspectedPlayerCode) || null;
  }, [playersList, inspectedPlayerCode]);

  const selectedAdminPlayer = useMemo(() => {
    const q = targetCode.trim().toUpperCase();
    if (!q) return playersList[0] || null;
    return (
      playersList.find(
        (p) =>
          (p.playerCode || '').toUpperCase() === q ||
          (p.islandName || '').toUpperCase() === q
      ) || null
    );
  }, [playersList, targetCode]);

  const updatePlayerByIsland = (islandName, updater) => {
    setPlayers((prev) => {
      const current = prev[islandName];
      if (!current) return prev;
      return {
        ...prev,
        [islandName]: updater(current),
      };
    });
  };

  const handleRegister = (e) => {
    e.preventDefault();
    setAuthError('');
    const commander = regCommander.trim();
    const islandName = regIsland.trim();
    const password = regPassword.trim();

    if (!commander || !islandName || password.length < 4) {
      setAuthError('نام فرمانده، نام جزیره و رمز عبور (حداقل ۴ کاراکتر) الزامی است.');
      return;
    }

    const duplicate = Object.keys(players).some(
      (k) => k.toLowerCase() === islandName.toLowerCase()
    );
    if (duplicate) {
      setAuthError('این نام جزیره یا شهر قبلاً ثبت شده است. لطفاً نام دیگری انتخاب کنید.');
      return;
    }

    const newPlayer = createInitialPlayer({ commander, islandName, password });
    setPlayers((prev) => ({ ...prev, [islandName]: newPlayer }));
    if (rememberMe) {
      writeJson(STORAGE_KEYS.rememberedLogin, { islandName, password });
    } else {
      try {
        localStorage.removeItem(STORAGE_KEYS.rememberedLogin);
      } catch {
        // Ignore storage errors
      }
    }
    setSession({ role: 'player', islandName });
    setActiveTab('city');
    setRegCommander('');
    setRegIsland('');
    setRegPassword('');
    showToast(`جزیره «${islandName}» ساخته شد!`, 'success');
  };

  const handleLogin = (e) => {
    e.preventDefault();
    setAuthError('');
    const islandName = loginIsland.trim();
    const password = loginPassword.trim();

    const foundKey = Object.keys(players).find(
      (k) => k.toLowerCase() === islandName.toLowerCase()
    );
    if (!foundKey) {
      setAuthError('جزیره‌ای با این نام پیدا نشد.');
      return;
    }
    const p = players[foundKey];
    if (p.password !== password) {
      setAuthError('رمز عبور اشتباه است.');
      return;
    }
    if (p.banned) {
      setAuthError('این حساب توسط مدیریت مسدود (بن) شده است.');
      return;
    }

    setSession({ role: 'player', islandName: foundKey });
    setActiveTab('city');
    setLoginIsland('');
    setLoginPassword('');
    showToast(`خوش آمدید، ${p.commander}!`, 'success');
  };

  const handleAdminLogin = (e) => {
    e.preventDefault();
    setAuthError('');
    if (adminUser.trim() === 'admin' && adminPass.trim() === 'ocean2026') {
      setSession({ role: 'admin' });
      setActiveTab('admin');
      setAdminUser('');
      setAdminPass('');
      showToast('وارد پنل مدیریت شدید.', 'success');
    } else {
      setAuthError('نام کاربری یا رمز عبور مدیریت اشتباه است.');
    }
  };

  const handleLogout = () => {
    setSession(null);
    setInspectedPlayerCode(null);
    setAuthError('');
  };

  const handleCopyId = async () => {
    if (!activePlayer?.playerCode) return;
    try {
      await navigator.clipboard.writeText(activePlayer.playerCode);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 1500);
    } catch {
      showToast('کپی انجام نشد.', 'error');
    }
  };

  const canAfford = (costs) => {
    if (!activePlayer) return false;
    return (
      activePlayer.resources.coins >= (costs.coins || 0) &&
      activePlayer.resources.wood >= (costs.wood || 0) &&
      activePlayer.resources.iron >= (costs.iron || 0) &&
      activePlayer.resources.energy >= (costs.energy || 0)
    );
  };

  const handleUpgradeBuilding = (buildingId) => {
    if (!activePlayer) return;
    const b = activePlayer.buildings.find((x) => x.id === buildingId);
    if (!b) return;
    const mult = 1 + (b.level - 1) * 0.45;
    const costs = {
      coins: Math.round(b.costs.coins * mult),
      wood: Math.round(b.costs.wood * mult),
      iron: Math.round(b.costs.iron * mult),
      energy: Math.round(b.costs.energy * mult),
    };
    if (!canAfford(costs)) {
      showToast('منابع کافی نیست.', 'error');
      return;
    }
    updatePlayerByIsland(activePlayer.islandName, (p) => ({
      ...p,
      resources: {
        coins: p.resources.coins - costs.coins,
        wood: p.resources.wood - costs.wood,
        iron: p.resources.iron - costs.iron,
        energy: p.resources.energy - costs.energy,
      },
      buildings: p.buildings.map((item) =>
        item.id === buildingId ? { ...item, level: item.level + 1 } : item
      ),
    }));
    showToast(`${b.name} به سطح ${b.level + 1} ارتقا یافت.`, 'success');
  };

  const handleUpgradeFarmSpeed = () => {
    if (!activePlayer) return;
    const lvl = activePlayer.farmSpeedLevel || 1;
    const costs = {
      coins: lvl * 120,
      wood: lvl * 80,
      iron: lvl * 50,
      energy: lvl * 40,
    };
    if (!canAfford(costs)) {
      showToast('منابع کافی برای ارتقای سرعت فارم نیست.', 'error');
      return;
    }
    updatePlayerByIsland(activePlayer.islandName, (p) => ({
      ...p,
      resources: {
        coins: p.resources.coins - costs.coins,
        wood: p.resources.wood - costs.wood,
        iron: p.resources.iron - costs.iron,
        energy: p.resources.energy - costs.energy,
      },
      farmSpeedLevel: lvl + 1,
    }));
    showToast(`سرعت فارم به سطح ${lvl + 1} رسید!`, 'success');
  };

  const handleBuyItem = (item) => {
    if (!activePlayer) return;
    const costs = {
      coins: item.costs.coins || 0,
      wood: 0,
      iron: item.costs.iron || 0,
      energy: item.costs.energy || 0,
    };
    if (!canAfford(costs)) {
      showToast('سکه، آهن یا انرژی کافی نیست.', 'error');
      return;
    }
    updatePlayerByIsland(activePlayer.islandName, (p) => {
      const prevEntry = p.inventory[item.id] || { qty: 0, level: 1 };
      return {
        ...p,
        resources: {
          coins: p.resources.coins - costs.coins,
          iron: p.resources.iron - costs.iron,
          energy: p.resources.energy - costs.energy,
          wood: p.resources.wood,
        },
        inventory: {
          ...p.inventory,
          [item.id]: { qty: prevEntry.qty + 1, level: prevEntry.level },
        },
      };
    });
    showToast(`${item.name} ساخته شد.`, 'success');
  };

  const handleAttackTarget = (target) => {
    if (!activePlayer) return;
    let totalAtk = myPower.atk;
    let helperName = '';

    if (coopFriendCode) {
      const friend = playersList.find((p) => p.playerCode === coopFriendCode);
      if (friend) {
        const fp = calcPlayerPower(friend);
        totalAtk += Math.round(fp.atk * 0.6);
        helperName = friend.commander;
      }
    }

    const won = totalAtk >= target.power;
    updatePlayerByIsland(activePlayer.islandName, (p) => ({
      ...p,
      resources: won
        ? {
            coins: p.resources.coins + target.reward.coins,
            wood: p.resources.wood + target.reward.wood,
            iron: p.resources.iron + target.reward.iron,
            energy: p.resources.energy + target.reward.energy,
          }
        : p.resources,
      stats: {
        battles: (p.stats?.battles || 0) + 1,
        wins: (p.stats?.wins || 0) + (won ? 1 : 0),
        losses: (p.stats?.losses || 0) + (won ? 0 : 1),
      },
    }));

    triggerBattleBanner(
      won ? 'پیروزی در نبرد!' : 'شکست در نبرد!',
      won
        ? `حمله به ${target.name}${helperName ? ` با کمک ${helperName}` : ''} موفقیت‌آمیز بود.`
        : `قدرت ناوگان شما برای فتح ${target.name} کافی نبود.`,
      won ? 'win' : 'lose'
    );
  };

  const sendFriendRequestByCode = (rawCode) => {
    if (!activePlayer) return;
    const code = (rawCode || '').trim().toUpperCase();
    if (!code || code === activePlayer.playerCode) {
      showToast('آیدی معتبر وارد کنید.', 'error');
      return;
    }
    const target = playersList.find((p) => (p.playerCode || '').toUpperCase() === code);
    if (!target) {
      showToast('بازیکنی با این آیدی پیدا نشد.', 'error');
      return;
    }
    if ((activePlayer.friends || []).includes(target.playerCode)) {
      showToast('این بازیکن در لیست دوستان شماست.', 'info');
      return;
    }
    if ((target.friendRequests || []).includes(activePlayer.playerCode)) {
      showToast('قبلاً برای این بازیکن درخواست فرستاده‌اید.', 'info');
      return;
    }

    updatePlayerByIsland(target.islandName, (p) => ({
      ...p,
      friendRequests: Array.from(new Set([...(p.friendRequests || []), activePlayer.playerCode])),
    }));
    showToast(`درخواست دوستی برای ${target.commander} ارسال شد.`, 'success');
  };

  const handleSendFriendRequest = (e) => {
    e.preventDefault();
    sendFriendRequestByCode(friendCodeInput);
    setFriendCodeInput('');
  };

  const handleAcceptFriend = (requesterCode) => {
    if (!activePlayer) return;
    const requester = playersList.find((p) => p.playerCode === requesterCode);
    updatePlayerByIsland(activePlayer.islandName, (p) => ({
      ...p,
      friends: Array.from(new Set([...(p.friends || []), requesterCode])),
      friendRequests: (p.friendRequests || []).filter((c) => c !== requesterCode),
    }));
    if (requester) {
      updatePlayerByIsland(requester.islandName, (p) => ({
        ...p,
        friends: Array.from(new Set([...(p.friends || []), activePlayer.playerCode])),
      }));
    }
    showToast('دوستی تایید شد.', 'success');
  };

  const handleDuelFriend = (friend) => {
    if (!activePlayer || !friend) return;
    const myTotal = myPower.atk + myPower.def;
    const fPower = calcPlayerPower(friend);
    const friendTotal = fPower.atk + fPower.def;
    const won = myTotal >= friendTotal;

    updatePlayerByIsland(activePlayer.islandName, (p) => ({
      ...p,
      stats: {
        battles: (p.stats?.battles || 0) + 1,
        wins: (p.stats?.wins || 0) + (won ? 1 : 0),
        losses: (p.stats?.losses || 0) + (won ? 0 : 1),
      },
    }));

    triggerBattleBanner(
      won ? 'پیروزی در دوئل!' : 'شکست در دوئل!',
      `مبارزه دوستانه با ${friend.commander} (${myTotal} در برابر ${friendTotal})`,
      won ? 'win' : 'lose'
    );
  };

  const FARM_COOLDOWN_MS = 60 * 1000;

  const farmInfo = useMemo(() => {
    if (!activePlayer) {
      return { farmLevel: 1, speedLevel: 1, remainingSec: 0, canCollect: false, gain: { coins: 0, wood: 0, iron: 0, energy: 0 } };
    }
    const farmBuilding = (activePlayer.buildings || []).find((b) => b.id === 'farm');
    const farmLevel = farmBuilding?.level || 1;
    const speedLevel = activePlayer.farmSpeedLevel || 1;
    const lastCollect = activePlayer.lastFarmCollectAt || 0;
    const elapsed = Math.max(0, nowTick - lastCollect);
    const remainingMs = Math.max(0, FARM_COOLDOWN_MS - elapsed);
    const remainingSec = Math.ceil(remainingMs / 1000);

    const multiplier = 1 + (farmLevel - 1) * 0.25 + (speedLevel - 1) * 0.35;
    const gain = {
      coins: Math.round(35 * multiplier),
      wood: Math.round(25 * multiplier),
      iron: Math.round(15 * multiplier),
      energy: Math.round(12 * multiplier),
    };

    return { farmLevel, speedLevel, remainingSec, canCollect: remainingMs === 0, gain };
  }, [activePlayer, nowTick]);

  const handleCollectFarm = () => {
    if (!activePlayer) return;
    if (!farmInfo.canCollect) {
      showToast(`هنوز آماده نیست! ${farmInfo.remainingSec} ثانیه دیگر صبر کنید.`, 'error');
      return;
    }

    const collectTime = Date.now();
    const gain = farmInfo.gain;

    updatePlayerByIsland(activePlayer.islandName, (p) => ({
      ...p,
      lastFarmCollectAt: collectTime,
      resources: {
        coins: p.resources.coins + gain.coins,
        wood: p.resources.wood + gain.wood,
        iron: p.resources.iron + gain.iron,
        energy: p.resources.energy + gain.energy,
      },
    }));
    setNowTick(collectTime);
    showToast(
      `برداشت انجام شد: +${gain.coins} سکه، +${gain.wood} چوب، +${gain.iron} آهن، +${gain.energy} انرژی`,
      'success'
    );
  };

  const handleAvatarChange = (e) => {
    const file = e.target.files?.[0];
    if (!file || !activePlayer) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        updatePlayerByIsland(activePlayer.islandName, (p) => ({
          ...p,
          avatar: reader.result,
        }));
        showToast('عکس پروفایل ذخیره شد.', 'success');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSendFeedback = (e) => {
    e.preventDefault();
    if (!activePlayer) return;
    const text = feedbackText.trim();
    if (!text) {
      showToast('متن پیام را وارد کنید.', 'error');
      return;
    }
    const entry = {
      id: 'fb_' + Date.now(),
      commander: activePlayer.commander,
      islandName: activePlayer.islandName,
      playerCode: activePlayer.playerCode,
      text,
      createdAt: new Date().toLocaleString('fa-IR'),
    };
    setFeedbacks((prev) => [entry, ...prev]);
    setFeedbackText('');
    showToast('انتقاد یا پیشنهاد شما ارسال شد.', 'success');
  };

  const handleToggleBan = () => {
    if (!selectedAdminPlayer) {
      showToast('ابتدا یک بازیکن انتخاب کنید.', 'error');
      return;
    }
    const nextBanned = !selectedAdminPlayer.banned;
    updatePlayerByIsland(selectedAdminPlayer.islandName, (p) => ({
      ...p,
      banned: nextBanned,
    }));
    showToast(
      nextBanned
        ? `بازیکن ${selectedAdminPlayer.commander} بن شد.`
        : `بن بازیکن ${selectedAdminPlayer.commander} برداشته شد.`,
      'info'
    );
  };

  const handleGiftPlayer = (e) => {
    e.preventDefault();
    if (!selectedAdminPlayer) {
      showToast('ابتدا یک بازیکن انتخاب کنید.', 'error');
      return;
    }
    const addCoins = Number(giftDrafts.coins) || 0;
    const addWood = Number(giftDrafts.wood) || 0;
    const addIron = Number(giftDrafts.iron) || 0;
    const addEnergy = Number(giftDrafts.energy) || 0;
    const qty = Math.max(0, Number(giftDrafts.itemQty) || 0);
    const lvl = Math.max(1, Number(giftDrafts.itemLevel) || 1);

    updatePlayerByIsland(selectedAdminPlayer.islandName, (p) => {
      const prevInv = p.inventory || {};
      const prevItem = prevInv[giftDrafts.itemId] || { qty: 0, level: 1 };
      return {
        ...p,
        resources: {
          coins: Math.max(0, p.resources.coins + addCoins),
          wood: Math.max(0, p.resources.wood + addWood),
          iron: Math.max(0, p.resources.iron + addIron),
          energy: Math.max(0, p.resources.energy + addEnergy),
        },
        inventory: {
          ...prevInv,
          [giftDrafts.itemId]: {
            qty: prevItem.qty + qty,
            level: Math.max(prevItem.level, lvl),
          },
        },
      };
    });
    showToast(`گیفت و منابع برای ${selectedAdminPlayer.commander} اعمال شد.`, 'success');
  };

  const handleAdjustPlayerItem = (itemId, deltaQty, deltaLevel) => {
    if (!selectedAdminPlayer) return;
    updatePlayerByIsland(selectedAdminPlayer.islandName, (p) => {
      const prevInv = p.inventory || {};
      const prev = prevInv[itemId] || { qty: 0, level: 1 };
      const nextQty = Math.max(0, (prev.qty || 0) + deltaQty);
      const nextLevel = Math.max(1, (prev.level || 1) + deltaLevel);
      return {
        ...p,
        inventory: {
          ...prevInv,
          [itemId]: { qty: nextQty, level: nextLevel },
        },
      };
    });
  };

  const handleAddCustomItem = (e) => {
    e.preventDefault();
    if (!newItemDraft.name.trim()) {
      showToast('نام آیتم را وارد کنید.', 'error');
      return;
    }
    const id = 'custom_' + Date.now();
    setCustomItems((prev) => [
      ...prev,
      {
        id,
        name: newItemDraft.name.trim(),
        desc: newItemDraft.desc.trim() || 'آیتم سفارشی مدیریت',
        atk: Number(newItemDraft.atk) || 0,
        def: Number(newItemDraft.def) || 0,
        costs: {
          coins: Number(newItemDraft.coins) || 0,
          wood: Number(newItemDraft.wood) || 0,
          iron: Number(newItemDraft.iron) || 0,
          energy: Number(newItemDraft.energy) || 0,
        },
      },
    ]);
    setNewItemDraft({
      name: '',
      desc: '',
      atk: '25',
      def: '20',
      coins: '120',
      wood: '0',
      iron: '40',
      energy: '25',
    });
    showToast('آیتم جدید اضافه شد.', 'success');
  };

  const handleConfirmItemPrice = (itemId) => {
    const d = draftPrices[itemId];
    if (!d) return;
    setPriceOverrides((prev) => ({
      ...prev,
      [itemId]: {
        coins: Math.max(0, Number(d.coins) || 0),
        wood: Math.max(0, Number(d.wood) || 0),
        iron: Math.max(0, Number(d.iron) || 0),
        energy: Math.max(0, Number(d.energy) || 0),
      },
    }));
    showToast('تغییرات قیمت تایید و ذخیره شد.', 'success');
  };

  const statusBadge = {
    local: { label: 'حالت محلی', cls: 'bg-slate-800 text-slate-300' },
    syncing: { label: 'در حال همگام‌سازی...', cls: 'bg-amber-950 text-amber-300 animate-pulse' },
    online: { label: 'آنلاین', cls: 'bg-emerald-950 text-emerald-300' },
    error: { label: 'خطای اتصال', cls: 'bg-rose-950 text-rose-300' },
  }[cloudStatus];

  const animationStyles = `
    @keyframes rbFadeUp {
      from { opacity: 0; transform: translateY(10px) scale(0.99); }
      to { opacity: 1; transform: translateY(0) scale(1); }
    }
    @keyframes rbFloat {
      0%, 100% { transform: translateY(0px); }
      50% { transform: translateY(-4px); }
    }
    @keyframes rbPop {
      0% { opacity: 0; transform: translate(-50%, -14px) scale(0.92); }
      100% { opacity: 1; transform: translate(-50%, 0) scale(1); }
    }
    .rb-fade-up { animation: rbFadeUp 0.28s cubic-bezier(0.22, 1, 0.36, 1) both; }
    .rb-float { animation: rbFloat 3.4s ease-in-out infinite; }
    .rb-toast-pop { animation: rbPop 0.24s cubic-bezier(0.22, 1, 0.36, 1) both; }
    .rb-card { transition: transform 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease; }
    .rb-card:hover { transform: translateY(-2px); border-color: rgba(56, 189, 248, 0.45); box-shadow: 0 10px 26px -14px rgba(14, 165, 233, 0.45); }
  `;

  if (!session) {
    return (
      <div dir="rtl" className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
        <style>{animationStyles}</style>
        <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-800 p-6 shadow-xl space-y-5 rb-fade-up">
          <div className="text-center space-y-1">
            <h1 className="text-2xl font-extrabold text-sky-400 rb-float">راز بقا</h1>
            <p className="text-xs text-slate-400">ورود، ثبت‌نام یا پنل مدیریت</p>
            <div className="pt-1">
              <span className={`inline-block text-[11px] px-2.5 py-0.5 rounded-full ${statusBadge.cls}`}>
                {statusBadge.label}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 bg-slate-950 p-1 rounded-xl border border-slate-800 text-xs">
            <button
              type="button"
              onClick={() => {
                setAuthTab('login');
                setAuthError('');
              }}
              className={`py-2 rounded-lg font-medium transition ${
                authTab === 'login' ? 'bg-sky-600 text-white' : 'text-slate-400'
              }`}
            >
              ورود
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthTab('register');
                setAuthError('');
              }}
              className={`py-2 rounded-lg font-medium transition ${
                authTab === 'register' ? 'bg-sky-600 text-white' : 'text-slate-400'
              }`}
            >
              ثبت‌نام
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthTab('admin');
                setAuthError('');
              }}
              className={`py-2 rounded-lg font-medium transition ${
                authTab === 'admin' ? 'bg-amber-600 text-white' : 'text-slate-400'
              }`}
            >
              مدیریت
            </button>
          </div>

          {authError && (
            <div className="rounded-xl bg-rose-950/70 border border-rose-700/60 text-rose-200 text-xs p-3 rb-fade-up">
              {authError}
            </div>
          )}

          {authTab === 'login' && (
            <form onSubmit={handleLogin} className="space-y-3 text-sm rb-fade-up">
              <div>
                <label className="block text-xs text-slate-400 mb-1">نام جزیره / شهر</label>
                <input
                  value={loginIsland}
                  onChange={(e) => setLoginIsland(e.target.value)}
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2"
                  placeholder="مثلاً جزیره نور"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">رمز عبور</label>
                <input
                  type="password"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2"
                  placeholder="رمز عبور"
                />
              </div>
              <button
                type="submit"
                className="w-full rounded-xl bg-sky-600 hover:bg-sky-500 active:scale-[0.99] transition py-2.5 font-semibold"
              >
                ورود به حساب
              </button>
            </form>
          )}

          {authTab === 'register' && (
            <form onSubmit={handleRegister} className="space-y-3 text-sm rb-fade-up">
              <div>
                <label className="block text-xs text-slate-400 mb-1">نام فرمانده</label>
                <input
                  value={regCommander}
                  onChange={(e) => setRegCommander(e.target.value)}
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2"
                  placeholder="مثلاً کاپیتان آرش"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">نام جزیره / شهر (یکتا)</label>
                <input
                  value={regIsland}
                  onChange={(e) => setRegIsland(e.target.value)}
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2"
                  placeholder="نام جزیره"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">رمز عبور (حداقل ۴ کاراکتر)</label>
                <input
                  type="password"
                  value={regPassword}
                  onChange={(e) => setRegPassword(e.target.value)}
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2"
                  placeholder="رمز عبور"
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none pt-1">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="rounded border-slate-700 bg-slate-950 text-sky-500 focus:ring-sky-500"
                />
                <span>مرا به خاطر بسپار (ذخیره خودکار نام جزیره و رمز برای ورود بعدی)</span>
              </label>
              <button
                type="submit"
                className="w-full rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.99] transition py-2.5 font-semibold"
              >
                ساخت جزیره و ثبت‌نام
              </button>
            </form>
          )}

          {authTab === 'admin' && (
            <form onSubmit={handleAdminLogin} className="space-y-3 text-sm rb-fade-up">
              <div>
                <label className="block text-xs text-slate-400 mb-1">نام کاربری مدیریت</label>
                <input
                  value={adminUser}
                  onChange={(e) => setAdminUser(e.target.value)}
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">رمز عبور مدیریت</label>
                <input
                  type="password"
                  value={adminPass}
                  onChange={(e) => setAdminPass(e.target.value)}
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2"
                />
              </div>
              <button
                type="submit"
                className="w-full rounded-xl bg-amber-600 hover:bg-amber-500 active:scale-[0.99] transition py-2.5 font-semibold"
              >
                ورود به پنل مدیریت
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  const isAdmin = session.role === 'admin';
  const navTabs = isAdmin
    ? [{ id: 'admin', label: 'پنل مدیریت' }]
    : [
        { id: 'city', label: 'شهر من' },
        { id: 'war', label: 'وسایل جنگی' },
        { id: 'attacks', label: 'حملات' },
        { id: 'friends', label: 'دوستان' },
        { id: 'leaderboard', label: 'برترین‌ها' },
        { id: 'profile', label: 'پروفایل' },
      ];

  return (
    <div dir="rtl" className="min-h-screen bg-slate-950 text-slate-100 pb-24">
      <style>{animationStyles}</style>

      {toast && (
        <div
          className={`fixed top-4 left-1/2 z-50 px-4 py-2.5 rounded-xl text-xs font-semibold shadow-lg border rb-toast-pop ${
            toast.type === 'error'
              ? 'bg-rose-950 border-rose-600 text-rose-100'
              : toast.type === 'success'
              ? 'bg-emerald-950 border-emerald-600 text-emerald-100'
              : 'bg-slate-900 border-sky-600 text-sky-100'
          }`}
        >
          {toast.msg}
        </div>
      )}

      {battleBanner && (
        <div className="fixed inset-0 z-40 pointer-events-none flex items-center justify-center p-4">
          <div
            className={`px-7 py-5 rounded-3xl border-2 text-center shadow-2xl rb-fade-up ${
              battleBanner.outcome === 'win'
                ? 'bg-emerald-950/95 border-emerald-400 text-emerald-100'
                : 'bg-rose-950/95 border-rose-400 text-rose-100'
            }`}
          >
            <p className="text-2xl font-black tracking-tight">{battleBanner.title}</p>
            <p className="text-xs opacity-90 mt-1">{battleBanner.subtitle}</p>
          </div>
        </div>
      )}

      {/* Modal: Inspect Other Player's Profile */}
      {inspectedPlayer && (
        <div
          onClick={() => setInspectedPlayerCode(null)}
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-700 p-5 space-y-4 shadow-2xl rb-fade-up"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-14 h-14 rounded-2xl bg-slate-950 border border-slate-700 overflow-hidden flex items-center justify-center">
                  {inspectedPlayer.avatar ? (
                    <img src={inspectedPlayer.avatar} alt="avatar" className="w-full h-full object-cover" />
                  ) : (
                    <span className="text-xs text-slate-400">آواتار</span>
                  )}
                </div>
                <div>
                  <h3 className="font-extrabold text-base">{inspectedPlayer.commander}</h3>
                  <p className="text-xs text-slate-400">
                    {inspectedPlayer.islandName} • {inspectedPlayer.playerCode}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInspectedPlayerCode(null)}
                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs"
              >
                بستن
              </button>
            </div>

            {(() => {
              const pwr = calcPlayerPower(inspectedPlayer);
              const wins = inspectedPlayer.stats?.wins || 0;
              const losses = inspectedPlayer.stats?.losses || 0;
              const battles = inspectedPlayer.stats?.battles || 0;
              return (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs">
                  <div className="rounded-xl bg-slate-950 border border-slate-800 p-2.5">
                    <div className="text-slate-400">حمله</div>
                    <div className="font-bold text-amber-300 text-sm">{pwr.atk}</div>
                  </div>
                  <div className="rounded-xl bg-slate-950 border border-slate-800 p-2.5">
                    <div className="text-slate-400">دفاع</div>
                    <div className="font-bold text-sky-300 text-sm">{pwr.def}</div>
                  </div>
                  <div className="rounded-xl bg-slate-950 border border-slate-800 p-2.5">
                    <div className="text-slate-400">برد</div>
                    <div className="font-bold text-emerald-400 text-sm">{wins}</div>
                  </div>
                  <div className="rounded-xl bg-slate-950 border border-slate-800 p-2.5">
                    <div className="text-slate-400">باخت / کل</div>
                    <div className="font-bold text-rose-300 text-sm">
                      {losses} / {battles}
                    </div>
                  </div>
                </div>
              );
            })()}

            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-slate-300">سطح ساختمان‌ها</p>
              <div className="grid grid-cols-2 gap-2 text-xs">
                {(inspectedPlayer.buildings || []).map((b) => (
                  <div key={b.id} className="rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 flex justify-between">
                    <span className="text-slate-300">{b.name}</span>
                    <span className="text-sky-400 font-bold">سطح {b.level}</span>
                  </div>
                ))}
              </div>
            </div>

            {activePlayer && activePlayer.playerCode !== inspectedPlayer.playerCode && (
              <div className="flex gap-2 pt-1">
                {(activePlayer.friends || []).includes(inspectedPlayer.playerCode) ? (
                  <button
                    type="button"
                    onClick={() => {
                      handleDuelFriend(inspectedPlayer);
                      setInspectedPlayerCode(null);
                    }}
                    className="flex-1 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-xs font-semibold transition"
                  >
                    دوئل دوستانه
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => sendFriendRequestByCode(inspectedPlayer.playerCode)}
                    className="flex-1 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-xs font-semibold transition"
                  >
                    ارسال درخواست دوستی
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      <header className="sticky top-0 z-30 bg-slate-950/90 backdrop-blur border-b border-slate-800">
        <div className="max-w-5xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-extrabold text-sky-400">راز بقا</h1>
              <span className={`text-[10px] px-2 py-0.5 rounded-full ${statusBadge.cls}`}>
                {statusBadge.label}
              </span>
              {!isAdmin && activePlayer && (
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-200">
                  {activePlayer.islandName}
                </span>
              )}
            </div>
            {!isAdmin && activePlayer ? (
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 mt-0.5">
                <span>آیدی: {activePlayer.playerCode}</span>
                <button
                  type="button"
                  onClick={handleCopyId}
                  className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] transition"
                >
                  {copiedId ? 'کپی شد' : 'کپی'}
                </button>
                <span className="text-amber-300">حمله: {myPower.atk}</span>
                <span className="text-sky-300">دفاع: {myPower.def}</span>
              </div>
            ) : (
              <p className="text-xs text-amber-400">حساب مدیریت</p>
            )}
          </div>

          {!isAdmin && activePlayer && (
            <div className="flex flex-wrap gap-2 text-xs">
              <span className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800">
                سکه: <strong className="text-amber-300">{activePlayer.resources.coins}</strong>
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800">
                چوب: <strong className="text-emerald-300">{activePlayer.resources.wood}</strong>
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800">
                آهن: <strong className="text-slate-200">{activePlayer.resources.iron}</strong>
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800">
                انرژی: <strong className="text-sky-300">{activePlayer.resources.energy}</strong>
              </span>
            </div>
          )}

          <div className="flex items-center gap-2">
            {cloudStore.isConfigured(cloudConfig) && (
              <button
                type="button"
                onClick={() => syncFromCloud(false)}
                className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs transition"
              >
                همگام‌سازی
              </button>
            )}
            <button
              type="button"
              onClick={handleLogout}
              className="px-3 py-1.5 rounded-xl bg-rose-950/70 hover:bg-rose-900 border border-rose-700/60 text-rose-200 text-xs transition"
            >
              خروج
            </button>
          </div>
        </div>
      </header>

      <main key={activeTab} className="max-w-5xl mx-auto px-4 pt-5 space-y-5 rb-fade-up">
        {!isAdmin && activePlayer && activeTab === 'city' && (
          <section className="space-y-4">
            <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4 flex flex-wrap items-center justify-between gap-3 rb-card">
              <div className="space-y-1">
                <h2 className="font-bold text-base">
                  فارم و تولید منابع (مزرعه سطح {farmInfo.farmLevel} • سرعت سطح {farmInfo.speedLevel})
                </h2>
                <p className="text-xs text-slate-400">
                  هر ۶۰ ثانیه قابل برداشت • مقدار فعلی: +{farmInfo.gain.coins} سکه، +{farmInfo.gain.wood} چوب، +{farmInfo.gain.iron} آهن، +{farmInfo.gain.energy} انرژی
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={handleCollectFarm}
                  disabled={!farmInfo.canCollect}
                  className={`px-4 py-2 rounded-xl text-xs font-semibold transition active:scale-95 ${
                    farmInfo.canCollect
                      ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      : 'bg-slate-800 text-slate-400 cursor-not-allowed'
                  }`}
                >
                  {farmInfo.canCollect ? 'برداشت منابع' : `انتظار (${farmInfo.remainingSec}s)`}
                </button>
                <button
                  type="button"
                  onClick={handleUpgradeFarmSpeed}
                  className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 active:scale-95 text-xs font-semibold transition"
                >
                  ارتقای سرعت فارم
                </button>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              {activePlayer.buildings.map((b) => {
                const mult = 1 + (b.level - 1) * 0.45;
                const costs = {
                  coins: Math.round(b.costs.coins * mult),
                  wood: Math.round(b.costs.wood * mult),
                  iron: Math.round(b.costs.iron * mult),
                  energy: Math.round(b.costs.energy * mult),
                };
                return (
                  <div key={b.id} className="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-3 rb-card">
                    <div className="flex items-center justify-between">
                      <h3 className="font-bold">{b.name}</h3>
                      <span className="text-xs px-2.5 py-0.5 rounded-full bg-sky-950 text-sky-300 border border-sky-700/50">
                        سطح {b.level}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400">
                      حمله: {b.baseAtk * b.level} | دفاع: {b.baseDef * b.level}
                    </p>
                    <div className="text-[11px] text-slate-300 flex flex-wrap gap-2">
                      <span>سکه: {costs.coins}</span>
                      <span>چوب: {costs.wood}</span>
                      <span>آهن: {costs.iron}</span>
                      <span>انرژی: {costs.energy}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleUpgradeBuilding(b.id)}
                      className="w-full py-2 rounded-xl bg-sky-600 hover:bg-sky-500 active:scale-[0.99] text-xs font-semibold transition"
                    >
                      ارتقای ساختمان
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {!isAdmin && activePlayer && activeTab === 'war' && (
          <section className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {allItems.map((item) => {
              const inv = activePlayer.inventory?.[item.id] || { qty: 0, level: 1 };
              return (
                <div key={item.id} className="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-3 rb-card">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="font-bold">{item.name}</h3>
                      <p className="text-xs text-slate-400">{item.desc}</p>
                    </div>
                    <span className="text-xs px-2 py-0.5 rounded bg-slate-800 text-slate-200">
                      تعداد: {inv.qty} (لول {inv.level})
                    </span>
                  </div>
                  <div className="text-xs text-slate-300 flex gap-3">
                    <span>حمله: {item.atk}</span>
                    <span>دفاع: {item.def}</span>
                  </div>
                  <div className="text-[11px] text-slate-400 flex flex-wrap gap-2">
                    {item.costs.coins > 0 && <span>سکه: {item.costs.coins}</span>}
                    {item.costs.iron > 0 && <span>آهن: {item.costs.iron}</span>}
                    {item.costs.energy > 0 && <span>انرژی: {item.costs.energy}</span>}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleBuyItem(item)}
                    className="w-full py-2 rounded-xl bg-amber-600 hover:bg-amber-500 active:scale-[0.99] text-xs font-semibold transition"
                  >
                    ساخت وسیله جنگی
                  </button>
                </div>
              );
            })}
          </section>
        )}

        {!isAdmin && activePlayer && activeTab === 'attacks' && (
          <section className="space-y-4">
            <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4 flex flex-wrap items-center justify-between gap-3 rb-card">
              <div>
                <h2 className="font-bold">حمله مشترک (کوآپ)</h2>
                <p className="text-xs text-slate-400">در صورت تمایل یک دوست را برای کمک در حمله انتخاب کنید</p>
              </div>
              <select
                value={coopFriendCode}
                onChange={(e) => setCoopFriendCode(e.target.value)}
                className="rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-xs"
              >
                <option value="">حمله انفرادی</option>
                {(activePlayer.friends || []).map((code) => {
                  const f = playersList.find((p) => p.playerCode === code);
                  if (!f) return null;
                  return (
                    <option key={code} value={code}>
                      همراه با {f.commander} ({f.islandName})
                    </option>
                  );
                })}
              </select>
            </div>

            <div className="grid sm:grid-cols-3 gap-4">
              {ENEMY_TARGETS.map((t) => (
                <div key={t.id} className="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-3 rb-card">
                  <div className="flex items-center justify-between">
                    <h3 className="font-bold">{t.name}</h3>
                    <span className="text-[11px] px-2 py-0.5 rounded bg-slate-800 text-slate-300">{t.type}</span>
                  </div>
                  <p className="text-xs text-rose-300">قدرت هدف: {t.power}</p>
                  <p className="text-[11px] text-slate-400">
                    غارت: {t.reward.coins} سکه، {t.reward.wood} چوب، {t.reward.iron} آهن
                  </p>
                  <button
                    type="button"
                    onClick={() => handleAttackTarget(t)}
                    className="w-full py-2 rounded-xl bg-rose-600 hover:bg-rose-500 active:scale-[0.99] text-xs font-semibold transition"
                  >
                    حمله کن
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {!isAdmin && activePlayer && activeTab === 'friends' && (
          <section className="space-y-4">
            <form onSubmit={handleSendFriendRequest} className="rounded-2xl bg-slate-900 border border-slate-800 p-4 flex flex-wrap gap-2 rb-card">
              <input
                value={friendCodeInput}
                onChange={(e) => setFriendCodeInput(e.target.value)}
                placeholder="آیدی شخصی دوست (مثلاً RB-XXXXX)"
                className="flex-1 min-w-[200px] rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm"
              />
              <button type="submit" className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-xs font-semibold transition">
                ارسال درخواست دوستی
              </button>
            </form>

            {(activePlayer.friendRequests || []).length > 0 && (
              <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-2">
                <h3 className="font-bold text-sm">درخواست‌های دریافتی</h3>
                {activePlayer.friendRequests.map((code) => (
                  <div key={code} className="flex items-center justify-between bg-slate-950 p-2.5 rounded-xl text-xs">
                    <button
                      type="button"
                      onClick={() => setInspectedPlayerCode(code)}
                      className="text-sky-300 hover:underline"
                    >
                      آیدی: {code} (مشاهده پروفایل)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAcceptFriend(code)}
                      className="px-3 py-1 rounded-lg bg-emerald-600 text-white"
                    >
                      تایید
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-3">
              <h3 className="font-bold text-sm">لیست دوستان</h3>
              {(activePlayer.friends || []).length === 0 ? (
                <p className="text-xs text-slate-400">هنوز دوستی اضافه نکرده‌اید.</p>
              ) : (
                <div className="grid sm:grid-cols-2 gap-3">
                  {activePlayer.friends.map((code) => {
                    const friend = playersList.find((p) => p.playerCode === code);
                    if (!friend) return null;
                    const fp = calcPlayerPower(friend);
                    return (
                      <div key={code} className="rounded-xl bg-slate-950 border border-slate-800 p-3 flex items-center justify-between gap-2 rb-card">
                        <div>
                          <button
                            type="button"
                            onClick={() => setInspectedPlayerCode(friend.playerCode)}
                            className="font-bold text-sm text-sky-300 hover:underline text-right"
                          >
                            {friend.commander}
                          </button>
                          <p className="text-xs text-slate-400">
                            {friend.islandName} • قدرت: {fp.atk + fp.def}
                          </p>
                        </div>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => setInspectedPlayerCode(friend.playerCode)}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs transition"
                          >
                            پروفایل
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDuelFriend(friend)}
                            className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-xs transition"
                          >
                            دوئل
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        )}

        {!isAdmin && activePlayer && activeTab === 'leaderboard' && (
          <section className="space-y-4">
            <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4 flex flex-wrap items-center justify-between gap-3 rb-card">
              <div>
                <h2 className="font-bold text-base">تالار برترین فرماندهان</h2>
                <p className="text-xs text-slate-400">روی هر بازیکن بزنید تا پروفایلش را ببینید و درخواست دوستی بدهید</p>
              </div>
              <div className="flex gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setLeaderboardSort('wins')}
                  className={`px-3 py-1.5 rounded-xl font-semibold transition ${
                    leaderboardSort === 'wins' ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  بیشترین برد
                </button>
                <button
                  type="button"
                  onClick={() => setLeaderboardSort('power')}
                  className={`px-3 py-1.5 rounded-xl font-semibold transition ${
                    leaderboardSort === 'power' ? 'bg-sky-600 text-white' : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  قوی‌ترین ناوگان
                </button>
              </div>
            </div>

            <div className="space-y-2.5">
              {rankedPlayers.map(({ player, totalPower, wins, winRate }, idx) => {
                const isMe = player.playerCode === activePlayer.playerCode;
                const isFriend = (activePlayer.friends || []).includes(player.playerCode);
                return (
                  <div
                    key={player.playerCode}
                    className={`rounded-2xl border p-3.5 flex flex-wrap items-center justify-between gap-3 rb-card ${
                      isMe ? 'bg-sky-950/30 border-sky-600/60' : 'bg-slate-900 border-slate-800'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className={`w-8 h-8 rounded-xl flex items-center justify-center font-extrabold text-xs ${
                          idx === 0
                            ? 'bg-amber-500 text-slate-950'
                            : idx === 1
                            ? 'bg-slate-300 text-slate-950'
                            : idx === 2
                            ? 'bg-orange-700 text-white'
                            : 'bg-slate-800 text-slate-300'
                        }`}
                      >
                        #{idx + 1}
                      </span>
                      <div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setInspectedPlayerCode(player.playerCode)}
                            className="font-bold text-sm hover:text-sky-300 transition"
                          >
                            {player.commander}
                          </button>
                          {isMe && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-sky-600/30 text-sky-200">
                              شما
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-400">
                          {player.islandName} • {player.playerCode} • نرخ برد: {winRate}%
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 text-xs">
                      <div className="text-left">
                        <div className="text-emerald-400 font-bold">{wins} برد</div>
                        <div className="text-amber-300">قدرت {totalPower}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setInspectedPlayerCode(player.playerCode)}
                        className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 transition"
                      >
                        پروفایل
                      </button>
                      {!isMe && !isFriend && (
                        <button
                          type="button"
                          onClick={() => sendFriendRequestByCode(player.playerCode)}
                          className="px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 font-semibold transition"
                        >
                          درخواست
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {!isAdmin && activePlayer && activeTab === 'profile' && (
          <section className="space-y-4">
            <div className="rounded-2xl bg-slate-900 border border-slate-800 p-5 flex flex-wrap items-center gap-4 rb-card">
              <div
                onClick={() => avatarInputRef.current?.click()}
                className="w-20 h-20 rounded-2xl bg-slate-950 border border-slate-700 overflow-hidden flex items-center justify-center cursor-pointer transition hover:border-sky-400"
                title="تغییر عکس پروفایل"
              >
                {activePlayer.avatar ? (
                  <img src={activePlayer.avatar} alt="avatar" className="w-full h-full object-cover" />
                ) : (
                  <span className="text-xs text-slate-400">عکس</span>
                )}
              </div>
              <input ref={avatarInputRef} type="file" accept="image/*" onChange={handleAvatarChange} className="hidden" />
              <div className="space-y-1">
                <h2 className="text-lg font-bold">{activePlayer.commander}</h2>
                <p className="text-xs text-slate-400">
                  جزیره: {activePlayer.islandName} | آیدی: {activePlayer.playerCode}
                </p>
                <div className="flex flex-wrap gap-3 text-xs pt-1">
                  <span className="text-emerald-400">برد: {activePlayer.stats?.wins || 0}</span>
                  <span className="text-rose-400">باخت: {activePlayer.stats?.losses || 0}</span>
                  <span className="text-sky-300">کل نبرد: {activePlayer.stats?.battles || 0}</span>
                  <span className="text-amber-300">حمله: {myPower.atk}</span>
                  <span className="text-indigo-300">دفاع: {myPower.def}</span>
                </div>
              </div>
            </div>

            <form onSubmit={handleSendFeedback} className="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-3 rb-card">
              <h3 className="font-bold text-sm">ارسال انتقاد یا پیشنهاد به مدیریت</h3>
              <textarea
                rows={3}
                value={feedbackText}
                onChange={(e) => setFeedbackText(e.target.value)}
                placeholder="نظر، انتقاد یا پیشنهاد خود را بنویسید..."
                className="w-full rounded-xl bg-slate-950 border border-slate-700 p-3 text-sm"
              />
              <button type="submit" className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-xs font-semibold transition">
                ارسال پیام
              </button>
            </form>
          </section>
        )}

        {isAdmin && activeTab === 'admin' && (
          <section className="space-y-5">
            <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-bold">تنظیمات اتصال آنلاین (Supabase)</h2>
                <span className={`text-xs px-2.5 py-0.5 rounded-full ${statusBadge.cls}`}>
                  {statusBadge.label}
                </span>
              </div>
              <p className="text-xs text-slate-400">
                برای آنلاین شدن واقعی بین همه کاربران و مینی‌اپ تلگرام، آدرس و کلید عمومی پروژه را وارد کنید (یا از متغیرهای محیطی `.env` استفاده کنید).
              </p>
              <div className="grid sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block text-slate-400 mb-1">Project URL</label>
                  <input
                    value={cloudConfig.url}
                    onChange={(e) => setCloudConfig((c) => ({ ...c, url: e.target.value }))}
                    placeholder="https://xxxx.supabase.co"
                    className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Anon Key</label>
                  <input
                    type="password"
                    value={cloudConfig.anonKey}
                    onChange={(e) => setCloudConfig((c) => ({ ...c, anonKey: e.target.value }))}
                    placeholder="eyJ..."
                    className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">نام جدول</label>
                  <input
                    value={cloudConfig.table}
                    onChange={(e) => setCloudConfig((c) => ({ ...c, table: e.target.value }))}
                    className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">شناسه جهان (Room ID)</label>
                  <input
                    value={cloudConfig.roomId}
                    onChange={(e) => setCloudConfig((c) => ({ ...c, roomId: e.target.value }))}
                    className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5"
                  />
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => syncFromCloud(false)}
                  className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-xs font-semibold"
                >
                  تست و همگام‌سازی اکنون
                </button>
              </div>
            </div>

            <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-bold">مدیریت بازیکن و اهدای منابع</h2>
                <button
                  type="button"
                  onClick={() => setPlayerPanelOpen((v) => !v)}
                  className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs"
                >
                  {playerPanelOpen ? 'بستن تب پلیر' : 'باز کردن تب پلیر'}
                </button>
              </div>

              {playerPanelOpen && (
                <div className="space-y-4" onClick={(e) => e.stopPropagation()}>
                  <div className="flex flex-wrap gap-2">
                    <input
                      value={targetCode}
                      onChange={(e) => setTargetCode(e.target.value)}
                      placeholder="جستجو با آیدی یا نام جزیره"
                      className="flex-1 min-w-[200px] rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm"
                    />
                    <button
                      type="button"
                      onClick={handleToggleBan}
                      className="px-4 py-2 rounded-xl bg-rose-700 hover:bg-rose-600 text-xs font-semibold"
                    >
                      {selectedAdminPlayer?.banned ? 'رفع بن بازیکن' : 'بن کردن بازیکن'}
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {playersList.map((p) => (
                      <button
                        key={p.playerCode}
                        type="button"
                        onClick={() => setTargetCode(p.playerCode)}
                        className={`px-2.5 py-1 rounded-lg text-xs border ${
                          selectedAdminPlayer?.playerCode === p.playerCode
                            ? 'bg-sky-600 border-sky-400 text-white'
                            : 'bg-slate-950 border-slate-800 text-slate-300'
                        }`}
                      >
                        {p.commander} ({p.playerCode})
                      </button>
                    ))}
                  </div>

                  {selectedAdminPlayer && (
                    <form onSubmit={handleGiftPlayer} className="space-y-3 bg-slate-950/70 border border-slate-800 rounded-xl p-4">
                      <div className="text-xs text-slate-300 flex flex-wrap gap-3">
                        <span>فرمانده: <strong>{selectedAdminPlayer.commander}</strong></span>
                        <span>جزیره: <strong>{selectedAdminPlayer.islandName}</strong></span>
                        <span>وضعیت: {selectedAdminPlayer.banned ? 'بن شده' : 'فعال'}</span>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                        <div>
                          <label className="block text-amber-300 mb-1">واریز سکه</label>
                          <input
                            type="number"
                            value={giftDrafts.coins}
                            onChange={(e) => setGiftDrafts((d) => ({ ...d, coins: e.target.value }))}
                            className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5"
                          />
                        </div>
                        <div>
                          <label className="block text-emerald-300 mb-1">واریز چوب</label>
                          <input
                            type="number"
                            value={giftDrafts.wood}
                            onChange={(e) => setGiftDrafts((d) => ({ ...d, wood: e.target.value }))}
                            className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5"
                          />
                        </div>
                        <div>
                          <label className="block text-slate-200 mb-1">واریز آهن</label>
                          <input
                            type="number"
                            value={giftDrafts.iron}
                            onChange={(e) => setGiftDrafts((d) => ({ ...d, iron: e.target.value }))}
                            className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5"
                          />
                        </div>
                        <div>
                          <label className="block text-sky-300 mb-1">واریز انرژی</label>
                          <input
                            type="number"
                            value={giftDrafts.energy}
                            onChange={(e) => setGiftDrafts((d) => ({ ...d, energy: e.target.value }))}
                            className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5"
                          />
                        </div>
                      </div>

                      <div className="grid sm:grid-cols-3 gap-3 text-xs">
                        <div>
                          <label className="block text-slate-400 mb-1">انتخاب آیتم</label>
                          <select
                            value={giftDrafts.itemId}
                            onChange={(e) => setGiftDrafts((d) => ({ ...d, itemId: e.target.value }))}
                            className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5"
                          >
                            {allItems.map((it) => (
                              <option key={it.id} value={it.id}>
                                {it.name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-slate-400 mb-1">تعداد گیفت</label>
                          <input
                            type="number"
                            value={giftDrafts.itemQty}
                            onChange={(e) => setGiftDrafts((d) => ({ ...d, itemQty: e.target.value }))}
                            className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5"
                          />
                        </div>
                        <div>
                          <label className="block text-slate-400 mb-1">حداقل لول</label>
                          <input
                            type="number"
                            value={giftDrafts.itemLevel}
                            onChange={(e) => setGiftDrafts((d) => ({ ...d, itemLevel: e.target.value }))}
                            className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5"
                          />
                        </div>
                      </div>

                      <button type="submit" className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold">
                        اعمال واریز و گیفت
                      </button>

                      <div className="pt-2 border-t border-slate-800 space-y-2">
                        <p className="text-xs font-semibold text-slate-300">مدیریت سریع آیتم‌های بازیکن</p>
                        <div className="grid sm:grid-cols-2 gap-2 text-xs">
                          {allItems.map((it) => {
                            const entry = selectedAdminPlayer.inventory?.[it.id] || { qty: 0, level: 1 };
                            return (
                              <div key={it.id} className="flex items-center justify-between bg-slate-900 px-3 py-2 rounded-lg">
                                <span>
                                  {it.name} ({entry.qty} عدد • لول {entry.level})
                                </span>
                                <div className="flex gap-1">
                                  <button type="button" onClick={() => handleAdjustPlayerItem(it.id, 1, 0)} className="px-2 py-0.5 rounded bg-slate-800">+تعداد</button>
                                  <button type="button" onClick={() => handleAdjustPlayerItem(it.id, -1, 0)} className="px-2 py-0.5 rounded bg-slate-800">-تعداد</button>
                                  <button type="button" onClick={() => handleAdjustPlayerItem(it.id, 0, 1)} className="px-2 py-0.5 rounded bg-sky-900">+لول</button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </form>
                  )}
                </div>
              )}
            </div>

            <form onSubmit={handleAddCustomItem} className="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-3">
              <h2 className="font-bold">افزودن آیتم / وسیله جنگی جدید</h2>
              <div className="grid sm:grid-cols-4 gap-3 text-xs">
                <div>
                  <label className="block text-slate-400 mb-1">نام آیتم</label>
                  <input value={newItemDraft.name} onChange={(e) => setNewItemDraft((d) => ({ ...d, name: e.target.value }))} className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5" />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">توضیح کوتاه</label>
                  <input value={newItemDraft.desc} onChange={(e) => setNewItemDraft((d) => ({ ...d, desc: e.target.value }))} className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5" />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">قدرت حمله</label>
                  <input type="number" value={newItemDraft.atk} onChange={(e) => setNewItemDraft((d) => ({ ...d, atk: e.target.value }))} className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5" />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">قدرت دفاع</label>
                  <input type="number" value={newItemDraft.def} onChange={(e) => setNewItemDraft((d) => ({ ...d, def: e.target.value }))} className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5" />
                </div>
                <div>
                  <label className="block text-amber-300 mb-1">قیمت سکه</label>
                  <input type="number" value={newItemDraft.coins} onChange={(e) => setNewItemDraft((d) => ({ ...d, coins: e.target.value }))} className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5" />
                </div>
                <div>
                  <label className="block text-emerald-300 mb-1">قیمت چوب</label>
                  <input type="number" value={newItemDraft.wood} onChange={(e) => setNewItemDraft((d) => ({ ...d, wood: e.target.value }))} className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5" />
                </div>
                <div>
                  <label className="block text-slate-200 mb-1">قیمت آهن</label>
                  <input type="number" value={newItemDraft.iron} onChange={(e) => setNewItemDraft((d) => ({ ...d, iron: e.target.value }))} className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5" />
                </div>
                <div>
                  <label className="block text-sky-300 mb-1">قیمت انرژی</label>
                  <input type="number" value={newItemDraft.energy} onChange={(e) => setNewItemDraft((d) => ({ ...d, energy: e.target.value }))} className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5" />
                </div>
              </div>
              <button type="submit" className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-xs font-semibold">
                افزودن آیتم
              </button>
            </form>

            <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-3">
              <h2 className="font-bold">آیتم‌های فعال فعلی (ویرایش قیمت با تایید)</h2>
              <div className="grid sm:grid-cols-2 gap-3 text-xs">
                {allItems.map((item) => {
                  const d = draftPrices[item.id] || { coins: '0', wood: '0', iron: '0', energy: '0' };
                  return (
                    <div key={item.id} className="rounded-xl bg-slate-950 border border-slate-800 p-3 space-y-2">
                      <div className="font-bold">{item.name}</div>
                      <div className="grid grid-cols-4 gap-2">
                        {['coins', 'wood', 'iron', 'energy'].map((res) => (
                          <div key={res}>
                            <label className="block text-[10px] text-slate-400 mb-0.5">{res}</label>
                            <input
                              type="number"
                              value={d[res]}
                              onChange={(e) =>
                                setDraftPrices((prev) => ({
                                  ...prev,
                                  [item.id]: { ...(prev[item.id] || d), [res]: e.target.value },
                                }))
                              }
                              className="w-full rounded bg-slate-900 border border-slate-700 px-2 py-1"
                            />
                          </div>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleConfirmItemPrice(item.id)}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold"
                      >
                        تایید تغییرات
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-3">
              <h2 className="font-bold">پیام‌ها و انتقادات بازیکنان</h2>
              {feedbacks.length === 0 ? (
                <p className="text-xs text-slate-400">پیامی ثبت نشده است.</p>
              ) : (
                <div className="space-y-2">
                  {feedbacks.map((f) => (
                    <div key={f.id} className="rounded-xl bg-slate-950 border border-slate-800 p-3 text-xs space-y-1">
                      <div className="flex items-center justify-between text-slate-400">
                        <span>{f.commander} ({f.islandName} • {f.playerCode})</span>
                        <span>{f.createdAt}</span>
                      </div>
                      <p className="text-slate-100">{f.text}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}
      </main>

      <nav className="fixed bottom-0 inset-x-0 z-30 bg-slate-950/95 backdrop-blur border-t border-slate-800">
        <div className="max-w-5xl mx-auto px-2 py-2 flex justify-around gap-1 overflow-x-auto">
          {navTabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`flex-1 min-w-[74px] py-2 rounded-xl text-xs font-semibold transition active:scale-95 ${
                activeTab === t.id ? 'bg-sky-600 text-white shadow-md shadow-sky-900/50' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </nav>
    </div>
  );
}