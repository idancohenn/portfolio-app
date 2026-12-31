import React, { useState, useEffect, useMemo } from 'react';
import { initializeApp } from 'firebase/app';
import { getAuth, signInWithCustomToken, onAuthStateChanged, signInWithPopup, GoogleAuthProvider, signOut } from 'firebase/auth';
import { getFirestore, collection, doc, onSnapshot, setDoc, deleteDoc, getDoc } from 'firebase/firestore';
import {
  Wallet, Plus, Trash2, RefreshCcw, BrainCircuit,
  Briefcase, TrendingDown,
  PieChart, X, Globe,
  ArrowRightLeft, Sparkles,
  TrendingUp, Edit2, Filter, LogOut, Copy, CheckCircle2, Settings,
  Newspaper, PencilLine, Bell, AlertTriangle, Activity,
  ArrowUpDown, ArrowUp, ArrowDown, SlidersHorizontal, Check, Search
} from 'lucide-react';

// --- Firebase Configuration ---
const firebaseConfig = {
  apiKey: "AIzaSyDsTa-TE41vy7JRD0NkwjG77Z6W2JPZuXc",
  authDomain: "myportfolio-tracker.firebaseapp.com",
  projectId: "myportfolio-tracker",
  storageBucket: "myportfolio-tracker.firebasestorage.app",
  messagingSenderId: "213503174907",
  appId: "1:213503174907:web:6f9466a33db39ec968a85e"
};
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const googleProvider = new GoogleAuthProvider();
const appId = typeof __app_id !== 'undefined' ? __app_id : 'portfolio-tracker-pro-v3';

// Sort field only — direction lives in its own toggle beside the menu
const SORT_OPTIONS = [
  { id: 'value', label: 'שווי' },
  { id: 'total', label: 'תשואה כוללת' },
  { id: 'daily', label: 'תשואה יומית' },
  { id: 'alpha', label: 'סדר אלפביתי', short: 'א-ב' },
  { id: 'sector', label: 'סקטור' },
  { id: 'platform', label: 'פלטפורמה' },
];
const NO_FILTERS = { platforms: [], sectors: [], profitability: null, owner: null };
// Filter groups where only one value can be picked at a time
const SINGLE_CHOICE_FILTERS = ['owner', 'profitability'];

// Money invested for עופרי is marked by her name in the holding's note; the rest is עידן's
const ownerOf = (h) => [h.note, h.name, h.symbol].some(field => (field || '').includes('עופרי')) ? 'ofri' : 'idan';

// Shape the add/edit form resets to — kept in one place so the defaults can't drift
const BLANK_HOLDING_FORM = {
  symbol: '', name: '', quantity: '', avgPrice: '', currency: 'USD',
  sector: 'טכנולוגיה', platform: 'OneZero', note: '',
};
const TEXT_SORTS = ['alpha', 'sector', 'platform'];

const PILL = { color: '#94a3b8', background: '#1e293b', border: '0.5px solid #334155', fontWeight: 400 };
const PILL_ACTIVE = { color: '#3b82f6', background: '#1e3a5f', border: '0.5px solid #1e40af', fontWeight: 500 };

const App = () => {
  const [user, setUser] = useState(null);
  const [holdings, setHoldings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isAdding, setIsAdding] = useState(false);
  const [activeTab, setActiveTab] = useState('home');
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);

  // Settings State (API Keys + Auto-refresh + Telegram)
  const [settings, setSettings] = useState({
    finnhubKey: '',
    autoRefresh: false,
    refreshInterval: 5,
    telegramEnabled: false,
    telegramBotToken: '',
    telegramChatId: '',
  });
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [telegramSetupMsg, setTelegramSetupMsg] = useState('');

  // Real-time Exchange Rate
  const [usdRate, setUsdRate] = useState(3.75);

  // AI Prompt State — track which prompt type is shown
  const [generatedPrompt, setGeneratedPrompt] = useState("");
  const [promptType, setPromptType] = useState(""); // "analysis" | "news"
  const [isCopied, setIsCopied] = useState(false);
  const [error, setError] = useState(null);

  const [formData, setFormData] = useState({ ...BLANK_HOLDING_FORM });

  // Manual price override for numeric ILS stocks
  const [manualPriceInput, setManualPriceInput] = useState('');

  // State for Editing
  const [editingId, setEditingId] = useState(null);

  // State for Expanding Holding Card Actions
  const [expandedHoldingId, setExpandedHoldingId] = useState(null);

  // Real Market Data
  const [marketData, setMarketData] = useState({});
  const [isRefreshingPrices, setIsRefreshingPrices] = useState(false);

  // Daily Snapshots for historical tracking
  const [dailySnapshots, setDailySnapshots] = useState({});

  // Price Alerts
  const [alerts, setAlerts] = useState([]);
  const [triggeredAlerts, setTriggeredAlerts] = useState([]);
  const [isAlertsModalOpen, setIsAlertsModalOpen] = useState(false);
  const [alertForm, setAlertForm] = useState({ symbol: '', type: 'below', targetPrice: '' });

  // Sorting State
  const [sortBy, setSortBy] = useState('daily');
  const [sortDir, setSortDir] = useState('desc');
  const [isSortMenuOpen, setIsSortMenuOpen] = useState(false);

  // Filtering State
  const [filters, setFilters] = useState(NO_FILTERS);
  const [isFilterMenuOpen, setIsFilterMenuOpen] = useState(false);
  const [search, setSearch] = useState('');

  const sectors = ['טכנולוגיה', 'שבבים', 'סייבר', 'פינטק', 'מדדים', 'קרנות סל', 'אגח', 'אנרגיה', 'צרכנות', 'תקשורת', 'דאטה סנטרים', 'ביומד', 'פיננסים', 'אחר'];
  const colors = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#06b6d4', '#f97316'];

  // Helper: is this a numeric ILS stock?
  const isNumericILS = (h) => h.currency === 'ILS' && /^\d+$/.test(h.symbol.trim().replace('.TA', ''));

  // Helper: daily-change display state based on the last actual trade time.
  // Daily changes "reset" each day at 09:30 (local Israel time): a trade counts as
  // current only if it happened after the most recent 09:30 boundary. This keeps
  // last session's change visible overnight, and zeroes it out at 09:30.
  // 'weekend' → show "—" | 'closed' → regular day, market closed → show 0% | 'live' → show real change
  const dailyChangeState = (mData) => {
    const now = new Date();
    const day = now.getDay();
    if (day === 0 || day === 6) return 'weekend'; // Sat / Sun
    const reset = new Date(now);
    reset.setHours(9, 30, 0, 0);
    if (now < reset) reset.setDate(reset.getDate() - 1); // before 09:30 → use yesterday's boundary
    const mt = mData?._marketTime;
    const tradedSinceReset = mt && new Date(mt) >= reset;
    return tradedSinceReset ? 'live' : 'closed';
  };

  // 1. Init & Fetch Exchange Rate
  useEffect(() => {
    const initApp = async () => {
      try {
        if (typeof __initial_auth_token !== 'undefined' && __initial_auth_token) {
          await signInWithCustomToken(auth, __initial_auth_token);
        }
        try {
          const res = await fetch('https://open.er-api.com/v6/latest/USD');
          const data = await res.json();
          if (data && data.rates && data.rates.ILS) {
            setUsdRate(data.rates.ILS);
          }
        } catch (e) {
          console.warn("Could not fetch live rate, using default.", e);
        }
      } catch (err) {
        setError("שגיאה בהתחברות הראשונית");
      }
    };
    initApp();
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setLoading(false);
    });
    return () => unsubscribe();
  }, []);

  // 1.5 Load Cached Market Data & User Settings
  useEffect(() => {
    if (!user) return;
    const fetchSettings = async () => {
      try {
        const docSnap = await getDoc(doc(db, 'artifacts', appId, 'users', user.uid, 'settings', 'config'));
        if (docSnap.exists()) setSettings(docSnap.data());
      } catch(e) {}
    };
    const loadCache = async () => {
      try {
        const cacheSnap = await getDoc(doc(db, 'artifacts', appId, 'users', user.uid, 'cache', 'marketData'));
        if (cacheSnap.exists()) {
          setMarketData(prev => Object.keys(prev).length === 0 ? cacheSnap.data() : prev);
        }
      } catch (e) {}
    };
    const loadDailySnapshots = async () => {
      try {
        const snapshotsSnap = await getDoc(doc(db, 'artifacts', appId, 'users', user.uid, 'cache', 'dailySnapshots'));
        if (snapshotsSnap.exists()) {
          setDailySnapshots(snapshotsSnap.data());
        }
      } catch (e) {}
    };
    const loadAlerts = async () => {
      try {
        const alertsSnap = await getDoc(doc(db, 'artifacts', appId, 'users', user.uid, 'cache', 'alerts'));
        if (alertsSnap.exists()) {
          setAlerts(alertsSnap.data().items || []);
        }
      } catch (e) {}
    };
    fetchSettings();
    loadCache();
    loadDailySnapshots();
    loadAlerts();
  }, [user]);

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    if (!user) return;
    try {
      await setDoc(doc(db, 'artifacts', appId, 'users', user.uid, 'settings', 'config'), settings);
      setIsSettingsOpen(false);
      fetchMarketPrices();
    } catch(e) {
      setError("שגיאה בשמירת הגדרות API");
    }
  };

  const handleGoogleLogin = async () => {
    setError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setError(`שגיאה בהתחברות: ${err.message}`);
    }
  };

  const handleLogout = async () => { await signOut(auth); };

  // 2. Data Fetching
  useEffect(() => {
    if (!user) return;
    const holdingsCol = collection(db, 'artifacts', appId, 'users', user.uid, 'holdings');
    const unsubscribe = onSnapshot(holdingsCol,
      (snapshot) => {
        setHoldings(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
        setLoading(false);
      },
      () => { setError("שגיאה בטעינת הנתונים"); setLoading(false); }
    );
    return () => unsubscribe();
  }, [user]);

  // 2.5 Real Market Data Fetching
  const fetchMarketPrices = async () => {
    if (holdings.length === 0) return;
    setIsRefreshingPrices(true);
    const newMarketData = { ...marketData };
    let cacheUpdated = false;
    let pricesChanged = false;

    // Fetch with abort timeout
    const fetchWithTimeout = async (url, timeout = 8000, options = {}) => {
      const controller = new AbortController();
      const id = setTimeout(() => controller.abort(), timeout);
      try {
        const res = await fetch(url, { ...options, signal: controller.signal });
        clearTimeout(id);
        return res;
      } catch (e) {
        clearTimeout(id);
        throw e;
      }
    };

    const uniqueHoldings = Array.from(new Map(holdings.map(h => [h.symbol.trim().toUpperCase(), h])).values());

    // Separate holdings by fetch strategy
    const usdWithFinnhub = [];
    const needsServerFetch = [];

    uniqueHoldings.forEach(h => {
      // Always attempt a fresh fetch. For numeric ILS funds the manual price
      // (if any) is kept as a fallback — failed fetches don't overwrite cache.
      if (h.currency === 'USD' && settings.finnhubKey) {
        usdWithFinnhub.push(h);
      } else {
        needsServerFetch.push(h);
      }
    });

    // 1. Fetch USD stocks directly from Finnhub (fast, no CORS issues)
    const finnhubPromises = usdWithFinnhub.map(async (h) => {
      const ticker = h.symbol.trim().toUpperCase();
      try {
        const res = await fetchWithTimeout(`https://finnhub.io/api/v1/quote?symbol=${ticker}&token=${settings.finnhubKey}`, 5000);
        if (res.ok) {
          const data = await res.json();
          if (data?.c > 0) {
            const dailyChangePct = data.pc > 0 ? ((data.c - data.pc) / data.pc) * 100 : 0;
            if (newMarketData[ticker]?.currentPrice !== data.c) pricesChanged = true;
            newMarketData[ticker] = { currentPrice: data.c, dailyChangePct, manualOverride: false, _marketTime: data.t ? data.t * 1000 : null };
            cacheUpdated = true;
            setMarketData({ ...newMarketData });
            return;
          }
        }
        // Finnhub failed, add to server fetch queue
        needsServerFetch.push(h);
      } catch (e) {
        // Finnhub failed, add to server fetch queue
        needsServerFetch.push(h);
      }
    });

    await Promise.all(finnhubPromises);

    // 2. Fetch remaining stocks via serverless function (handles CORS, ILS stocks)
    if (needsServerFetch.length > 0) {
      const tickers = needsServerFetch.map(h => {
        const ticker = h.symbol.trim().toUpperCase();
        // Add .TA suffix for ILS stocks if not present
        if (h.currency === 'ILS' && !ticker.includes('.') && !/^\d+$/.test(ticker)) {
          return `${ticker}.TA`;
        }
        return ticker;
      });

      try {
        const res = await fetchWithTimeout(`/api/quote?tickers=${encodeURIComponent(tickers.join(','))}`, 15000);
        if (res.ok) {
          const data = await res.json();
          if (data?.results) {
            data.results.forEach(result => {
              if (result.success) {
                // Map back to original ticker format stored in holdings
                const originalTicker = needsServerFetch.find(h => {
                  const t = h.symbol.trim().toUpperCase();
                  return t === result.symbol || `${t}.TA` === result.symbol || result.symbol === t.replace('.TA', '');
                })?.symbol.trim().toUpperCase() || result.symbol;

                if (newMarketData[originalTicker]?.currentPrice !== result.currentPrice) pricesChanged = true;
                newMarketData[originalTicker] = {
                  currentPrice: result.currentPrice,
                  dailyChangePct: result.dailyChangePct,
                  manualOverride: false,
                  _marketTime: result.marketTime ?? null
                };
                cacheUpdated = true;
              } else {
                console.warn(`Could not update price for ${result.symbol}: ${result.error}`);
              }
            });
            setMarketData({ ...newMarketData });
          }
        }
      } catch (e) {
        console.error('Server fetch failed:', e);
      }
    }

    setIsRefreshingPrices(false);

    if (pricesChanged) {
      newMarketData._lastUpdated = new Date().toISOString();
      setMarketData({ ...newMarketData });
    }

    if (cacheUpdated && user) {
      try {
        await setDoc(doc(db, 'artifacts', appId, 'users', user.uid, 'cache', 'marketData'), newMarketData);
        // Save daily snapshot
        await saveDailySnapshot(newMarketData);
      } catch (e) {}
    }

    // Check price alerts
    checkPriceAlerts(newMarketData);
  };

  // Save daily snapshot for historical tracking
  const saveDailySnapshot = async (currentMarketData) => {
    if (!user || holdings.length === 0) return;
    
    const today = new Date().toISOString().split('T')[0];
    
    // Calculate current stats for snapshot
    let totalValueILS = 0;
    let totalValueUSD = 0;
    const holdingsSnapshot = {};
    
    holdings.forEach(h => {
      const ticker = h.symbol.trim().toUpperCase();
      const isILS = h.currency === 'ILS';
      const mData = currentMarketData[ticker] || { currentPrice: isILS ? h.avgPrice / 100 : h.avgPrice };
      const currentPrice = mData.currentPrice;
      const valueInCurrency = h.quantity * currentPrice;
      const valueILS = isILS ? valueInCurrency : valueInCurrency * usdRate;
      const valueUSD = isILS ? valueInCurrency / usdRate : valueInCurrency;
      
      totalValueILS += valueILS;
      totalValueUSD += valueUSD;
      holdingsSnapshot[ticker] = { price: currentPrice, value: valueILS, quantity: h.quantity };
    });
    
    const snapshot = {
      totalValueILS,
      totalValueUSD,
      holdings: holdingsSnapshot,
      usdRate,
      timestamp: new Date().toISOString()
    };
    
    try {
      const newSnapshots = { ...dailySnapshots, [today]: snapshot };
      await setDoc(doc(db, 'artifacts', appId, 'users', user.uid, 'cache', 'dailySnapshots'), newSnapshots);
      setDailySnapshots(newSnapshots);
    } catch (e) {
      console.error('Failed to save daily snapshot:', e);
    }
  };

  // Check price alerts
  const checkPriceAlerts = (newMarketData) => {
    const triggered = [];
    
    alerts.filter(a => a.active).forEach(alert => {
      const price = newMarketData[alert.symbol]?.currentPrice;
      if (!price) return;
      
      const shouldTrigger = 
        (alert.type === 'below' && price <= alert.targetPrice) ||
        (alert.type === 'above' && price >= alert.targetPrice);
      
      if (shouldTrigger) {
        triggered.push({
          ...alert,
          currentPrice: price,
          triggeredAt: new Date().toISOString()
        });
      }
    });
    
    if (triggered.length > 0) {
      setTriggeredAlerts(triggered);
      const updatedAlerts = alerts.map(a => {
        const wasTriggered = triggered.find(t => t.id === a.id);
        return wasTriggered ? { ...a, active: false, triggeredAt: wasTriggered.triggeredAt } : a;
      });
      setAlerts(updatedAlerts);
      saveAlerts(updatedAlerts);
      sendTelegramAlerts(triggered);
    }
  };

  const sendTelegramMessage = async (message) => {
    if (!settings.telegramChatId || !settings.telegramBotToken?.trim()) {
      return { success: false, error: 'Telegram not configured' };
    }

    try {
      const res = await fetch('/api/telegram-notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chatId: settings.telegramChatId,
          message,
          botToken: settings.telegramBotToken || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) return { success: false, error: data.error || 'Failed' };
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  };

  const sendTelegramAlerts = async (triggered) => {
    if (!settings.telegramEnabled || !settings.telegramChatId || !settings.telegramBotToken) return;

    for (const alert of triggered) {
      const currencySymbol = alert.currency === 'USD' ? '$' : '₪';
      const direction = alert.type === 'below' ? 'ירדה מתחת' : 'עלתה מעל';
      const message =
        `🔔 התראת מחיר — MyWealth\n\n` +
        `${alert.symbol} ${direction} ל-${currencySymbol}${alert.targetPrice}\n` +
        `מחיר נוכחי: ${currencySymbol}${alert.currentPrice?.toFixed(2)}`;

      await sendTelegramMessage(message);
    }
  };

  const fetchTelegramChatId = async () => {
    if (!settings.telegramBotToken?.trim()) {
      setTelegramSetupMsg('הכנס קודם Bot Token מ-BotFather');
      return;
    }
    setTelegramSetupMsg('מחפש Chat ID...');
    try {
      const res = await fetch('/api/telegram-chat-id', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ botToken: settings.telegramBotToken.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setTelegramSetupMsg(data.error || 'שגיאה בחיפוש Chat ID');
        return;
      }
      setSettings(prev => ({ ...prev, telegramChatId: String(data.chatId) }));
      setTelegramSetupMsg(`נמצא! Chat ID: ${data.chatId}${data.firstName ? ` (${data.firstName})` : ''}`);
    } catch (e) {
      setTelegramSetupMsg('שגיאה בחיבור לטלגרם');
    }
  };

  const testTelegram = async () => {
    setTelegramSetupMsg('שולח הודעת בדיקה...');
    const result = await sendTelegramMessage('✅ MyWealth — חיבור טלגרם עובד! תקבל כאן התראות מחיר.');
    setTelegramSetupMsg(result.success ? 'הודעת בדיקה נשלחה לטלגרם!' : (result.error || 'שליחה נכשלה'));
  };

  // Save alerts to Firestore
  const saveAlerts = async (alertsToSave) => {
    if (!user) return;
    try {
      await setDoc(doc(db, 'artifacts', appId, 'users', user.uid, 'cache', 'alerts'), { items: alertsToSave });
    } catch (e) {}
  };

  // Add new alert
  const addAlert = async () => {
    if (!alertForm.symbol || !alertForm.targetPrice) return;
    
    const holding = holdings.find(h => h.symbol.trim().toUpperCase() === alertForm.symbol);
    const newAlert = {
      id: crypto.randomUUID(),
      symbol: alertForm.symbol,
      type: alertForm.type,
      targetPrice: parseFloat(alertForm.targetPrice),
      currency: holding?.currency || 'USD',
      active: true,
      createdAt: new Date().toISOString()
    };
    
    const updatedAlerts = [...alerts, newAlert];
    setAlerts(updatedAlerts);
    await saveAlerts(updatedAlerts);
    setAlertForm({ symbol: '', type: 'below', targetPrice: '' });
  };

  // Delete alert
  const deleteAlert = async (alertId) => {
    const updatedAlerts = alerts.filter(a => a.id !== alertId);
    setAlerts(updatedAlerts);
    await saveAlerts(updatedAlerts);
  };

  // Dismiss triggered alert notification
  const dismissTriggeredAlert = (alertId) => {
    setTriggeredAlerts(prev => prev.filter(a => a.id !== alertId));
  };

  useEffect(() => {
    if (holdings.length > 0) fetchMarketPrices();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [holdings.length, settings.finnhubKey]);

  // Auto-refresh prices at configurable interval
  useEffect(() => {
    if (!settings.autoRefresh || holdings.length === 0) return;

    const intervalMs = (settings.refreshInterval || 5) * 60 * 1000;
    const interval = setInterval(() => {
      fetchMarketPrices();
    }, intervalMs);

    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [holdings.length, settings.autoRefresh, settings.refreshInterval]);

  // Save manual price override for numeric ILS stocks
  const saveManualPrice = async (holding, priceStr) => {
    const price = parseFloat(priceStr);
    if (isNaN(price) || price <= 0) return;
    const ticker = holding.symbol.trim().toUpperCase();
    const updated = { ...marketData, [ticker]: { currentPrice: price, dailyChangePct: marketData[ticker]?.dailyChangePct || 0, manualOverride: true, _marketTime: Date.now() } };
    setMarketData(updated);
    if (user) {
      try {
        await setDoc(doc(db, 'artifacts', appId, 'users', user.uid, 'cache', 'marketData'), updated);
      } catch(e) {}
    }
  };

  // 3. Complex Calculations
  const computeStats = (list) => {
    let totalInvestedILS = 0, currentTotalILS = 0, dailyChangeILS = 0, currentTotalUSD = 0, localILS = 0, foreignILS = 0;
    const sectorMap = {};
    list.forEach(h => {
      const isILS = h.currency === 'ILS';
      const avgPriceCalc = isILS ? h.avgPrice / 100 : h.avgPrice;
      const investedInCurrency = h.quantity * avgPriceCalc;
      const investedILS = isILS ? investedInCurrency : investedInCurrency * usdRate;
      totalInvestedILS += investedILS;
      const mData = marketData[h.symbol.trim().toUpperCase()] || { currentPrice: avgPriceCalc, dailyChangePct: 0 };
      const currentInCurrency = h.quantity * mData.currentPrice;
      const currentILS = isILS ? currentInCurrency : currentInCurrency * usdRate;
      currentTotalILS += currentILS;
      currentTotalUSD += isILS ? currentInCurrency / usdRate : currentInCurrency;
      if (isILS) localILS += currentILS; else foreignILS += currentILS;
      const sectorName = (h.sector || 'אחר').trim();
      sectorMap[sectorName] = (sectorMap[sectorName] || 0) + currentILS;
      // Only count today's change if the stock actually traded today
      const effectiveDailyPct = dailyChangeState(mData) === 'live' ? mData.dailyChangePct : 0;
      const dailyChangeRatio = effectiveDailyPct / 100;
      const prevDayValueILS = currentILS / (1 + dailyChangeRatio);
      dailyChangeILS += (currentILS - prevDayValueILS);
    });
    const totalChangeILS = currentTotalILS - totalInvestedILS;
    const totalChangePct = totalInvestedILS > 0 ? (totalChangeILS / totalInvestedILS) * 100 : 0;
    const dailyChangePct = (currentTotalILS - dailyChangeILS) > 0 ? (dailyChangeILS / (currentTotalILS - dailyChangeILS)) * 100 : 0;
    const sectorStats = Object.keys(sectorMap).map((name, idx) => ({
      name, value: sectorMap[name],
      percentage: currentTotalILS > 0 ? (sectorMap[name] / currentTotalILS) * 100 : 0,
      color: colors[idx % colors.length]
    })).sort((a, b) => b.value - a.value);
    return {
      currentTotalUSD, currentTotalILS, totalChangeILS, totalChangePct, dailyChangeILS, dailyChangePct,
      sectorStats,
      geoLocal: currentTotalILS > 0 ? (localILS / currentTotalILS) * 100 : 0,
      geoForeign: currentTotalILS > 0 ? (foreignILS / currentTotalILS) * 100 : 0
    };
  };
  const stats = useMemo(() => computeStats(holdings), [holdings, usdRate, marketData]);

  // Sorting Logic
  const sortedHoldings = useMemo(() => {
    const priceOf = (h) => (h.currency === 'ILS' ? h.avgPrice / 100 : h.avgPrice);
    const quoteOf = (h) => marketData[h.symbol.trim().toUpperCase()] || { currentPrice: priceOf(h) };
    const valueILS = (h) => {
      const value = h.quantity * quoteOf(h).currentPrice;
      return h.currency === 'ILS' ? value : value * usdRate;
    };

    // Text fields sort alphabetically; everything else numerically
    const textOf = (h) => {
      switch (sortBy) {
        case 'alpha': return h.symbol || '';
        case 'sector': return h.sector || '';
        case 'platform': return h.platform || '';
        default: return null;
      }
    };
    const numberOf = (h) => {
      switch (sortBy) {
        case 'total': {
          const price = priceOf(h);
          return price > 0 ? (quoteOf(h).currentPrice - price) / price : 0;
        }
        // The same effective value shown on screen (0 when market closed)
        case 'daily': {
          const mData = quoteOf(h);
          return dailyChangeState(mData) === 'live' ? (mData.dailyChangePct || 0) : 0;
        }
        default: return valueILS(h);
      }
    };

    const factor = sortDir === 'asc' ? 1 : -1;
    return [...holdings].sort((a, b) => {
      const textA = textOf(a);
      if (textA !== null) {
        const compared = textA.localeCompare(textOf(b));
        // Within one sector/platform, keep the biggest holding first
        return compared !== 0 ? compared * factor : valueILS(b) - valueILS(a);
      }
      return (numberOf(a) - numberOf(b)) * factor;
    });
  }, [holdings, marketData, usdRate, sortBy, sortDir]);

  // Only platforms and sectors actually present in the portfolio are offered
  const filterOptions = useMemo(() => {
    const distinct = (key) => [...new Set(holdings.map(h => (h[key] || '').trim()).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b));
    return { platforms: distinct('platform'), sectors: distinct('sector') };
  }, [holdings]);

  const activeFilterCount =
    filters.platforms.length + filters.sectors.length + (filters.profitability ? 1 : 0) + (filters.owner ? 1 : 0);

  const visibleHoldings = useMemo(() => {
    if (activeFilterCount === 0) return sortedHoldings;
    return sortedHoldings.filter(h => {
      if (filters.owner && ownerOf(h) !== filters.owner) return false;
      if (filters.platforms.length && !filters.platforms.includes((h.platform || '').trim())) return false;
      if (filters.sectors.length && !filters.sectors.includes((h.sector || '').trim())) return false;
      if (filters.profitability) {
        const price = h.currency === 'ILS' ? h.avgPrice / 100 : h.avgPrice;
        const mData = marketData[h.symbol.trim().toUpperCase()] || { currentPrice: price };
        // Break even counts as profitable, so every holding matches exactly one side
        const isProfitable = mData.currentPrice >= price;
        if (filters.profitability === 'profit' && !isProfitable) return false;
        if (filters.profitability === 'loss' && isProfitable) return false;
      }
      return true;
    });
  }, [sortedHoldings, filters, activeFilterCount, marketData]);

  // The KPIs at the top follow the active filters; the insights tab stays on the whole portfolio
  const kpiStats = useMemo(
    () => activeFilterCount === 0 ? stats : computeStats(visibleHoldings),
    [stats, visibleHoldings, activeFilterCount, usdRate, marketData]);

  // Free-text search runs after the filters, and stays out of activeFilterCount so
  // the filter button's badge keeps counting only the filter menu's selections.
  const searchedHoldings = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return visibleHoldings;
    return visibleHoldings.filter(h =>
      [h.symbol, h.note, h.sector, h.platform].some(field => (field || '').toLowerCase().includes(term)));
  }, [visibleHoldings, search]);

  const toggleFilterValue = (key, value) => setFilters(prev => ({
    ...prev,
    [key]: prev[key].includes(value) ? prev[key].filter(v => v !== value) : [...prev[key], value],
  }));

  const clearSearchAndFilters = () => { setSearch(''); setFilters(NO_FILTERS); };
  const clearLabel = search.trim() && activeFilterCount > 0
    ? 'נקה חיפוש וסינון'
    : search.trim() ? 'נקה חיפוש' : 'נקה סינון';

  const activeSort = SORT_OPTIONS.find(o => o.id === sortBy) || SORT_OPTIONS[0];
  const sortDirLabel = TEXT_SORTS.includes(sortBy)
    ? (sortDir === 'desc' ? 'ת-א' : 'א-ב')
    : (sortDir === 'desc' ? 'מהגבוה לנמוך' : 'מהנמוך לגבוה');

  // 4. Generate AI Analysis Prompt
  const generateAiPrompt = () => {
    if (holdings.length === 0) return;
    let text = "שלום, אני מבקש שתשמש כיועץ השקעות מומחה ותנתח את תיק ההשקעות שלי. אלו הנתונים המעודכנים של האחזקות שלי:\n\n";
    const sortedForPrompt = [...holdings].sort((a, b) => a.symbol.localeCompare(b.symbol));
    sortedForPrompt.forEach(h => {
      const priceForCalc = h.currency === 'ILS' ? h.avgPrice / 100 : h.avgPrice;
      const mData = marketData[h.symbol.trim().toUpperCase()] || { currentPrice: priceForCalc };
      const currentPrice = mData.currentPrice;
      const symbolCurrency = h.currency === 'USD' ? '$' : '₪';
      const profitPct = priceForCalc > 0 ? ((currentPrice - priceForCalc) / priceForCalc) * 100 : 0;
      text += `- [${h.symbol}${h.note ? ` — ${h.note}` : ''}] סקטור: ${h.sector}. פלטפורמה: ${h.platform || 'לא צוין'}. כמות: ${h.quantity}. מחיר קניה: ${symbolCurrency}${priceForCalc.toFixed(2)}, מחיר נוכחי: ${symbolCurrency}${currentPrice.toFixed(2)} (תשואה: ${profitPct > 0 ? '+' : ''}${profitPct.toFixed(1)}%).\n`;
    });
    text += `\nשער דולר רציף לעיונך בעת החישובים: ₪${usdRate.toFixed(3)}\n\n`;
    text += "משימות לניתוח:\n";
    text += "1. סקירה כללית: מה דעתך על הפיזור של התיק הנוכחי?\n";
    text += "2. רמת סיכון: הערך את רמת הסיכון של התיק (נמוכה/בינונית/גבוהה) והסבר בקצרה למה.\n";
    text += "3. חשיפה עודפת: האם יש מניות או סקטורים שאני חשוף אליהם יותר מדי וכדאי לי לשקול למכור/להקטין?\n";
    text += "4. הזדמנויות: בהתבסס על מצב השוק הנוכחי, אילו סקטורים או סוגי נכסים חסרים לי בתיק שכדאי לי לשקול להוסיף?\n";
    text += "5. סיכום: תן לי 3 המלצות פרקטיות וברורות להמשך דרכי.\n\n";
    text += "אנא ענה בעברית רהוטה וברורה. אני מבין שזהו אינו ייעוץ פיננסי מחייב אלא דעה מקצועית בלבד.";
    setGeneratedPrompt(text);
    setPromptType("analysis");
    setIsCopied(false);
  };

  // 5. Generate News Prompt
  const generateNewsPrompt = () => {
    if (holdings.length === 0) return;
    const symbols = [...new Set(holdings.map(h => `${h.symbol}${h.note ? ` (${h.note})` : ''}`))]
    let text = `שלום, אני מחזיק במניות הבאות בתיק ההשקעות שלי:\n\n`;
    holdings.forEach(h => {
      const priceForCalc = h.currency === 'ILS' ? h.avgPrice / 100 : h.avgPrice;
      const mData = marketData[h.symbol.trim().toUpperCase()] || { currentPrice: priceForCalc };
      const symbolCurrency = h.currency === 'USD' ? '$' : '₪';
      text += `- [${h.symbol}${h.note ? ` — ${h.note}` : ''}] סקטור: ${h.sector}, מחיר נוכחי: ${symbolCurrency}${mData.currentPrice.toFixed(2)}\n`;
    });
    text += `\nאנא בצע סריקת חדשות עדכנית לכל אחת מהמניות/נכסים הנ"ל ודווח לי:\n`;
    text += `1. חדשות רלוונטיות: האם יש אירועים, הכרזות או התפתחויות אחרונות לגבי כל מניה שעשויות להשפיע על מחירה?\n`;
    text += `2. אזהרות ואותות: האם יש דגלים אדומים, תוצאות רבעוניות מאכזבות, שינויי הנהלה, תביעות משפטיות, או כל דבר אחר שכדאי לי לדעת?\n`;
    text += `3. סנטימנט שוק: מה הסנטימנט הכללי בשוק לגבי כל מניה — האם היא בעלייה, ירידה, או נייטרלית?\n`;
    text += `4. מה לעקוב: לאילו אירועים קרובים כדאי לי לשים לב (דוחות רבעוניים, ימי משקיעים, החלטות ריבית רלוונטיות וכד')?\n\n`;
    text += `אנא ענה בעברית ברורה, עם כותרת לכל מניה. אני מבין שזהו אינו ייעוץ פיננסי מחייב אלא מידע כללי בלבד.`;
    setGeneratedPrompt(text);
    setPromptType("news");
    setIsCopied(false);
  };

  const copyToClipboard = async () => {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(generatedPrompt);
      } else {
        const textArea = document.createElement("textarea");
        textArea.value = generatedPrompt;
        textArea.style.position = 'fixed';
        textArea.style.opacity = '0';
        document.body.appendChild(textArea);
        textArea.focus();
        textArea.select();
        document.execCommand('copy');
        document.body.removeChild(textArea);
      }
      setIsCopied(true);
      setTimeout(() => setIsCopied(false), 2500);
    } catch (err) {
      setError('לא הצלחנו להעתיק אוטומטית, אנא העתק ידנית.');
    }
  };

  const handleAddHolding = async (e) => {
    e.preventDefault();
    if (!user) return;
    try {
      const holdingData = { ...formData, quantity: parseFloat(formData.quantity), avgPrice: parseFloat(formData.avgPrice), createdAt: new Date().toISOString() };
      if (editingId) {
        await setDoc(doc(db, 'artifacts', appId, 'users', user.uid, 'holdings', editingId), holdingData);
        setEditingId(null);
      } else {
        await setDoc(doc(db, 'artifacts', appId, 'users', user.uid, 'holdings', crypto.randomUUID()), holdingData);
      }
      setIsAdding(false);
      setFormData({ ...BLANK_HOLDING_FORM });
      setManualPriceInput('');
    } catch (err) { setError("שגיאה בשמירת הנכס"); }
  };

  const deleteHolding = async (id) => {
    if (!user) return;
    try { await deleteDoc(doc(db, 'artifacts', appId, 'users', user.uid, 'holdings', id)); }
    catch (err) { setError("שגיאה במחיקת הנכס"); }
  };

  const openEditModal = (holding) => {
    setFormData({
      symbol: holding.symbol, name: holding.name || '', quantity: holding.quantity,
      avgPrice: holding.avgPrice, currency: holding.currency, sector: holding.sector,
      platform: holding.platform, note: holding.note || ''
    });
    // Pre-fill manual price if available
    const ticker = holding.symbol.trim().toUpperCase();
    if (isNumericILS(holding) && marketData[ticker]) {
      setManualPriceInput(marketData[ticker].currentPrice.toString());
    } else {
      setManualPriceInput('');
    }
    setEditingId(holding.id);
    setIsAdding(true);
  };

  const handleCloseModal = () => {
    setIsAdding(false);
    setEditingId(null);
    setManualPriceInput('');
    setFormData({ ...BLANK_HOLDING_FORM });
  };

  const renderDonutChart = () => {
    let cumulativePercent = 0;
    return (
      <svg viewBox="0 0 100 100" className="w-48 h-48 mx-auto drop-shadow-xl transform -rotate-90">
        {stats.sectorStats.map((s) => {
          const dashArray = `${s.percentage} ${100 - s.percentage}`;
          const dashOffset = -cumulativePercent;
          cumulativePercent += s.percentage;
          return (
            <circle key={s.name} cx="50" cy="50" r="40" fill="transparent"
              stroke={s.color} strokeWidth="20" strokeDasharray={dashArray} strokeDashoffset={dashOffset}
              pathLength="100" className="transition-all duration-1000 ease-out" />
          );
        })}
        <circle cx="50" cy="50" r="30" fill="white" />
      </svg>
    );
  };

  // Sparkline Component - shows 7-day price trend
  const Sparkline = ({ symbol, width = 120, height = 40 }) => {
    const data = useMemo(() => {
      const dates = Object.keys(dailySnapshots).sort().slice(-7);
      return dates.map(date => dailySnapshots[date]?.holdings?.[symbol]?.price).filter(p => p != null);
    }, [symbol, dailySnapshots]);

    if (!data || data.length < 2) return null;
    
    const min = Math.min(...data);
    const max = Math.max(...data);
    const range = max - min || 1;
    
    const points = data.map((v, i) => {
      const x = (i / (data.length - 1)) * width;
      const y = height - 4 - ((v - min) / range) * (height - 8);
      return `${x},${y}`;
    }).join(' ');
    
    const isUp = data[data.length - 1] >= data[0];
    const changePercent = ((data[data.length - 1] - data[0]) / data[0] * 100).toFixed(1);
    
    return (
      <div className="rounded-xl p-3" style={{background:'#1a2332'}}>
        <div className="flex justify-between items-center mb-2">
          <span className="text-[10px]" style={{color:'#64748b'}}>7 ימים אחרונים</span>
          <span className="text-[11px] font-bold" style={{color: isUp ? '#22c55e' : '#ef4444'}}>
            {isUp ? '+' : ''}{changePercent}%
          </span>
        </div>
        <svg width={width} height={height} className="w-full">
          <polyline
            points={points}
            fill="none"
            stroke={isUp ? '#22c55e' : '#ef4444'}
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
    );
  };

  // Performance Chart Component
  const PerformanceChart = ({ period = '1m' }) => {
    const [chartPeriod, setChartPeriod] = useState(period);
    
    const chartData = useMemo(() => {
      const allDates = Object.keys(dailySnapshots).sort();
      const now = new Date();
      let startDate;
      
      switch (chartPeriod) {
        case '7d': startDate = new Date(now - 7 * 24 * 60 * 60 * 1000); break;
        case '1m': startDate = new Date(now - 30 * 24 * 60 * 60 * 1000); break;
        case '3m': startDate = new Date(now - 90 * 24 * 60 * 60 * 1000); break;
        case '1y': startDate = new Date(now - 365 * 24 * 60 * 60 * 1000); break;
        default: startDate = new Date(0);
      }
      
      const startStr = startDate.toISOString().split('T')[0];
      return allDates
        .filter(d => d >= startStr)
        .map(d => ({ date: d, value: dailySnapshots[d]?.totalValueILS || 0 }));
    }, [dailySnapshots, chartPeriod]);

    if (chartData.length < 2) {
      return (
        <div className="bg-white p-6 rounded-[24px] shadow-sm border border-slate-100">
          <h3 className="font-bold text-slate-600 mb-4 flex items-center gap-2">
            <Activity size={18} /> ביצועים לאורך זמן
          </h3>
          <p className="text-center text-slate-400 py-8 text-sm">
            צריך לפחות 2 ימים של נתונים.<br/>המשך לרענן מחירים מדי יום.
          </p>
        </div>
      );
    }

    const values = chartData.map(d => d.value);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const range = max - min || 1;
    const width = 280;
    const height = 120;
    
    const points = chartData.map((d, i) => {
      const x = (i / (chartData.length - 1)) * width;
      const y = height - 10 - ((d.value - min) / range) * (height - 20);
      return `${x},${y}`;
    }).join(' ');

    const areaPoints = `0,${height} ${points} ${width},${height}`;
    const isUp = chartData[chartData.length - 1].value >= chartData[0].value;
    const changePercent = ((chartData[chartData.length - 1].value - chartData[0].value) / chartData[0].value * 100).toFixed(1);

    return (
      <div className="bg-white p-6 rounded-[24px] shadow-sm border border-slate-100">
        <div className="flex justify-between items-start mb-4">
          <div>
            <h3 className="font-bold text-slate-600 flex items-center gap-2">
              <Activity size={18} /> ביצועים לאורך זמן
            </h3>
            <p className="text-lg font-black mt-1" style={{color: isUp ? '#22c55e' : '#ef4444'}}>
              {isUp ? '+' : ''}{changePercent}%
            </p>
          </div>
          <div className="flex gap-1">
            {[{id: '7d', label: 'ש׳'}, {id: '1m', label: 'ח׳'}, {id: '3m', label: '3ח׳'}, {id: '1y', label: 'ש׳'}, {id: 'all', label: 'הכל'}].map(p => (
              <button
                key={p.id}
                onClick={() => setChartPeriod(p.id)}
                className={`px-2 py-1 text-[10px] rounded-lg font-bold transition-all ${chartPeriod === p.id ? 'bg-blue-500 text-white' : 'bg-slate-100 text-slate-500'}`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
        <svg viewBox={`0 0 ${width} ${height}`} className="w-full">
          <defs>
            <linearGradient id="chartGradient" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={isUp ? '#22c55e' : '#ef4444'} stopOpacity="0.3" />
              <stop offset="100%" stopColor={isUp ? '#22c55e' : '#ef4444'} stopOpacity="0" />
            </linearGradient>
          </defs>
          <polygon points={areaPoints} fill="url(#chartGradient)" />
          <polyline
            points={points}
            fill="none"
            stroke={isUp ? '#22c55e' : '#ef4444'}
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <div className="flex justify-between text-[10px] text-slate-400 mt-2">
          <span>{chartData[0]?.date}</span>
          <span>{chartData[chartData.length - 1]?.date}</span>
        </div>
      </div>
    );
  };

  // Correlation Heatmap Component
  const CorrelationHeatmap = () => {
    const correlationData = useMemo(() => {
      const symbols = holdings.map(h => h.symbol.trim().toUpperCase()).slice(0, 8);
      const dates = Object.keys(dailySnapshots).sort();
      
      if (dates.length < 5 || symbols.length < 2) return null;
      
      // Calculate daily returns for each symbol
      const returns = {};
      symbols.forEach(symbol => {
        returns[symbol] = [];
        for (let i = 1; i < dates.length; i++) {
          const prev = dailySnapshots[dates[i-1]]?.holdings?.[symbol]?.price;
          const curr = dailySnapshots[dates[i]]?.holdings?.[symbol]?.price;
          if (prev && curr && prev > 0) {
            returns[symbol].push((curr - prev) / prev);
          }
        }
      });
      
      // Calculate Pearson correlation
      const pearson = (x, y) => {
        const n = Math.min(x.length, y.length);
        if (n < 3) return 0;
        const sumX = x.slice(0, n).reduce((a, b) => a + b, 0);
        const sumY = y.slice(0, n).reduce((a, b) => a + b, 0);
        const sumXY = x.slice(0, n).reduce((a, b, i) => a + b * y[i], 0);
        const sumX2 = x.slice(0, n).reduce((a, b) => a + b * b, 0);
        const sumY2 = y.slice(0, n).reduce((a, b) => a + b * b, 0);
        const num = n * sumXY - sumX * sumY;
        const den = Math.sqrt((n * sumX2 - sumX * sumX) * (n * sumY2 - sumY * sumY));
        return den === 0 ? 0 : num / den;
      };
      
      // Build correlation matrix
      const matrix = {};
      symbols.forEach(a => {
        matrix[a] = {};
        symbols.forEach(b => {
          matrix[a][b] = pearson(returns[a] || [], returns[b] || []);
        });
      });
      
      // Find high correlations for insight
      let highCorrelations = [];
      symbols.forEach((a, i) => {
        symbols.slice(i + 1).forEach(b => {
          if (matrix[a][b] > 0.7) {
            highCorrelations.push({ a, b, corr: matrix[a][b] });
          }
        });
      });
      
      return { symbols, matrix, highCorrelations };
    }, [holdings, dailySnapshots]);

    if (!correlationData) {
      return (
        <div className="bg-white p-4 rounded-[24px] shadow-sm border border-slate-100">
          <h3 className="font-bold text-slate-600 mb-2 flex items-center gap-2">
            מטריצת קורלציה
          </h3>
          <p className="text-center text-slate-400 py-4 text-sm">
            צריך לפחות 5 ימים של נתונים ו-2 מניות
          </p>
        </div>
      );
    }

    const { symbols, matrix, highCorrelations } = correlationData;
    
    const getColor = (corr) => {
      if (corr > 0.7) return '#ef4444';
      if (corr > 0.3) return '#f59e0b';
      return '#22c55e';
    };

    return (
      <div className="bg-white p-4 rounded-[24px] shadow-sm border border-slate-100">
        <h3 className="font-bold text-slate-600 mb-2">מטריצת קורלציה</h3>
        <p className="text-[10px] text-slate-500 mb-3">
          אדום = נעים יחד (סיכון), ירוק = מפוזר
        </p>
        <div className="grid gap-1" style={{
          gridTemplateColumns: `32px repeat(${symbols.length}, 1fr)`
        }}>
          <div></div>
          {symbols.map(s => (
            <div key={s} className="text-[8px] text-center truncate text-slate-500 font-medium">{s.slice(0, 4)}</div>
          ))}
          {symbols.map(row => (
            <React.Fragment key={row}>
              <div className="text-[8px] text-right pr-1 text-slate-500 font-medium leading-6">{row.slice(0, 4)}</div>
              {symbols.map(col => (
                <div
                  key={col}
                  className="aspect-square rounded"
                  style={{
                    backgroundColor: getColor(matrix[row]?.[col] || 0),
                    opacity: 0.3 + Math.abs(matrix[row]?.[col] || 0) * 0.7
                  }}
                  title={`${row}/${col}: ${((matrix[row]?.[col] || 0) * 100).toFixed(0)}%`}
                />
              ))}
            </React.Fragment>
          ))}
        </div>
        {highCorrelations.length > 0 && (
          <p className="text-[11px] text-amber-600 mt-3 bg-amber-50 p-2 rounded-lg">
            <AlertTriangle size={12} className="inline ml-1" />
            {highCorrelations[0].a} ו-{highCorrelations[0].b} מאוד מתואמות ({(highCorrelations[0].corr * 100).toFixed(0)}%)
          </p>
        )}
        {highCorrelations.length === 0 && symbols.length >= 2 && (
          <p className="text-[11px] text-green-600 mt-3 bg-green-50 p-2 rounded-lg">
            <CheckCircle2 size={12} className="inline ml-1" />
            התיק שלך מפוזר היטב - המניות לא נעות יחד
          </p>
        )}
      </div>
    );
  };

  // TWR/IRR Calculations
  const advancedStats = useMemo(() => {
    const dates = Object.keys(dailySnapshots).sort();
    if (dates.length < 2) return null;
    
    const firstSnapshot = dailySnapshots[dates[0]];
    const lastSnapshot = dailySnapshots[dates[dates.length - 1]];
    
    if (!firstSnapshot || !lastSnapshot) return null;
    
    // Simple TWR approximation (without considering cash flows)
    const twr = ((lastSnapshot.totalValueILS / firstSnapshot.totalValueILS) - 1) * 100;
    
    // Days between first and last snapshot
    const daysDiff = (new Date(dates[dates.length - 1]) - new Date(dates[0])) / (1000 * 60 * 60 * 24);
    
    // Annualized return (IRR approximation)
    const years = daysDiff / 365;
    const irr = years > 0 ? (Math.pow(lastSnapshot.totalValueILS / firstSnapshot.totalValueILS, 1 / years) - 1) * 100 : 0;
    
    return { twr, irr, days: Math.round(daysDiff) };
  }, [dailySnapshots]);

  // Alert Notification Component
  const AlertNotifications = () => {
    if (triggeredAlerts.length === 0) return null;
    
    return (
      <div className="fixed top-16 left-4 right-4 z-50 space-y-2">
        {triggeredAlerts.map(alert => (
          <div
            key={alert.id}
            className="bg-yellow-500 text-black rounded-2xl p-4 shadow-lg animate-in slide-in-from-top"
          >
            <div className="flex justify-between items-start">
              <div>
                <div className="font-bold flex items-center gap-2">
                  <Bell size={16} /> התראת מחיר!
                </div>
                <div className="text-sm mt-1">
                  {alert.symbol} {alert.type === 'below' ? 'ירד מתחת' : 'עלה מעל'} ל-
                  {alert.currency === 'USD' ? '$' : '₪'}{alert.targetPrice}
                </div>
                <div className="text-xs mt-1 opacity-80">
                  מחיר נוכחי: {alert.currency === 'USD' ? '$' : '₪'}{alert.currentPrice?.toFixed(2)}
                </div>
              </div>
              <button onClick={() => dismissTriggeredAlert(alert.id)} className="p-1 hover:bg-yellow-400 rounded">
                <X size={18} />
              </button>
            </div>
          </div>
        ))}
      </div>
    );
  };

  if (loading) return <div className="flex h-screen items-center justify-center bg-slate-50"><RefreshCcw className="animate-spin text-blue-600" /></div>;

  if (!user) {
    return (
      <div className="min-h-screen bg-slate-900 flex flex-col items-center justify-center p-8 text-center" dir="rtl">
        <div className="w-20 h-20 bg-blue-600 rounded-3xl flex items-center justify-center mb-8 shadow-2xl">
          <Wallet size={40} className="text-white" />
        </div>
        <h1 className="text-4xl font-black text-white mb-4 tracking-tight">MyWealth Pro</h1>
        <p className="text-slate-400 mb-12">התחבר עם חשבון הגוגל שלך כדי לסנכרן את התיק בין כל המכשירים בצורה מאובטחת.</p>
        <button onClick={handleGoogleLogin} className="w-full max-w-xs bg-white text-slate-900 font-bold py-4 px-6 rounded-2xl flex items-center justify-center gap-3 shadow-xl active:scale-95 transition-all">
          <img src="https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg" alt="Google" className="w-6 h-6" />
          התחבר עם Google
        </button>
      </div>
    );
  }

  return (
    <div className="min-h-screen font-sans pb-24" style={{background:'#0d1117', color:'#e2e8f0'}} dir="rtl">
      
      {/* Alert Notifications */}
      <AlertNotifications />

      <header className="px-5 py-4 pt-safe flex items-center justify-between sticky top-0 z-20" style={{background:'#0d1117', borderBottom:'0.5px solid #1e293b'}}>
        {/* DOM first = visually RIGHT in RTL: profile + title */}
        <div className="flex items-center gap-3">
          <button onClick={() => setIsProfileMenuOpen(true)} className="flex-shrink-0 rounded-full overflow-hidden transition-opacity hover:opacity-80 active:opacity-60" style={{width:34, height:34, border:'2px solid #1e293b'}}>
            {user?.photoURL
              ? <img src={user.photoURL} alt="פרופיל" className="w-full h-full object-cover" />
              : <div className="w-full h-full flex items-center justify-center" style={{background:'#1e293b', color:'#94a3b8'}}><LogOut size={15} /></div>
            }
          </button>
          <div>
            <h1 className="text-xl tracking-tight" style={{fontWeight:700, color:'#f1f5f9', letterSpacing:'-0.4px'}}>MyWealth</h1>
            <p className="text-[9px] flex items-center gap-1 mt-0.5" style={{color:'#64748b', fontWeight:400}}>
              <ArrowRightLeft size={9} /> שער דולר רציף: ₪{usdRate.toFixed(3)}
            </p>
          </div>
        </div>
        {/* DOM second = visually LEFT in RTL: Refresh, Settings, + */}
        <div className="flex items-center gap-4">
          <button onClick={fetchMarketPrices} disabled={isRefreshingPrices} className="flex items-center justify-center w-8 h-8 rounded-full transition-colors disabled:opacity-50" style={{background:'#1e293b', color:'#94a3b8'}}>
            <RefreshCcw size={15} className={isRefreshingPrices ? 'animate-spin' : ''} />
          </button>
          <button onClick={() => setIsSettingsOpen(true)} className="flex items-center justify-center w-8 h-8 rounded-full transition-colors" style={{background:'#1e293b', color:'#94a3b8'}}>
            <Settings size={15} />
          </button>
          <button onClick={() => { setEditingId(null); setIsAdding(true); }} className="flex items-center justify-center w-8 h-8 rounded-full active:scale-90 transition-transform" style={{background:'#3b82f6', color:'#fff'}}>
            <Plus size={20} />
          </button>
        </div>
      </header>

      {/* Profile menu modal */}
      {isProfileMenuOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center pb-8 px-4" style={{background:'rgba(0,0,0,0.6)'}} onClick={() => setIsProfileMenuOpen(false)}>
          <div className="w-full max-w-sm rounded-2xl p-5 flex flex-col items-center gap-4" style={{background:'#1e293b'}} onClick={e => e.stopPropagation()}>
            {user?.photoURL && <img src={user.photoURL} alt="פרופיל" className="w-16 h-16 rounded-full" />}
            <div className="text-center">
              <p className="font-semibold" style={{color:'#f1f5f9'}}>{user?.displayName}</p>
              <p className="text-sm mt-0.5" style={{color:'#64748b'}}>{user?.email}</p>
            </div>
            <button onClick={() => { setIsProfileMenuOpen(false); handleLogout(); }} className="w-full py-3 rounded-xl font-medium flex items-center justify-center gap-2" style={{background:'#0f172a', color:'#ef4444'}}>
              <LogOut size={16} /> התנתק
            </button>
            <button onClick={() => setIsProfileMenuOpen(false)} className="w-full py-2.5 rounded-xl text-sm" style={{color:'#64748b'}}>
              ביטול
            </button>
          </div>
        </div>
      )}

      <main className="px-4 py-4 max-w-md mx-auto">

        {activeTab === 'home' && (
          <div className="space-y-3 animate-in fade-in duration-300">

            {/* Portfolio Summary Card */}
            <div className="rounded-[20px] p-5" style={{background:'#111827', border:'0.5px solid #1e293b'}}>
              <p className="text-[10px] uppercase tracking-widest mb-1" style={{color:'#94a3b8', fontWeight:400}}>{activeFilterCount > 0 ? 'שווי אחזקות מסוננות' : 'שווי תיק נוכחי'}</p>
              <p className="text-[32px] leading-none mb-1" style={{fontWeight:700, color:'#f8fafc', letterSpacing:'-1.5px', direction:'ltr', textAlign:'right'}}>
                ₪{kpiStats.currentTotalILS.toLocaleString(undefined, { maximumFractionDigits: 0 })}
              </p>
              <p className="text-[12px] mb-4" style={{color:'#64748b', direction:'ltr', textAlign:'right', fontWeight:400}}>
                ${kpiStats.currentTotalUSD.toLocaleString(undefined, { maximumFractionDigits: 0 })}
              </p>
              <div className="flex" style={{borderTop:'0.5px solid #1e293b', paddingTop:'14px'}}>
                <div className="flex-1">
                  <p className="text-[9px] uppercase tracking-wider mb-1.5" style={{color:'#94a3b8', fontWeight:400}}>תשואה כוללת</p>
                  <p className="text-[14px] mb-0.5" style={{fontWeight:600, letterSpacing:'-0.3px', color: kpiStats.totalChangePct >= 0 ? '#22c55e' : '#ef4444', direction:'ltr', textAlign:'right'}}>
                    {kpiStats.totalChangePct >= 0 ? '+' : '−'}₪{Math.abs(kpiStats.totalChangeILS).toLocaleString(undefined, { maximumFractionDigits: 0 })}
                  </p>
                  <p className="text-[10px]" style={{color: kpiStats.totalChangePct >= 0 ? '#22c55e' : '#ef4444', fontWeight:400, direction:'ltr', textAlign:'right'}}>
                    {kpiStats.totalChangePct >= 0 ? '+' : ''}{kpiStats.totalChangePct.toFixed(2)}%
                  </p>
                </div>
                <div className="flex-1 pr-4" style={{borderRight:'0.5px solid #1e293b'}}>
                  <p className="text-[9px] uppercase tracking-wider mb-1.5" style={{color:'#94a3b8', fontWeight:400}}>תשואה יומית</p>
                  <p className="text-[14px] mb-0.5" style={{fontWeight:600, letterSpacing:'-0.3px', color: kpiStats.dailyChangePct >= 0 ? '#22c55e' : '#ef4444', direction:'ltr', textAlign:'right'}}>
                    {kpiStats.dailyChangePct >= 0 ? '+' : '−'}₪{Math.abs(kpiStats.dailyChangeILS).toLocaleString(undefined, { maximumFractionDigits: 0 })}
                  </p>
                  <p className="text-[10px]" style={{color: kpiStats.dailyChangePct >= 0 ? '#22c55e' : '#ef4444', fontWeight:400, direction:'ltr', textAlign:'right'}}>
                    {kpiStats.dailyChangePct >= 0 ? '+' : ''}{kpiStats.dailyChangePct.toFixed(2)}%
                  </p>
                </div>
              </div>
            </div>

            {/* Holdings Header */}
            <div className="flex items-center justify-between px-1 pt-1">
              <h3 className="text-[13px]" style={{color:'#94a3b8', fontWeight:600, letterSpacing:'0.2px'}}>אחזקות</h3>
              {/* RTL order: filter sits rightmost, then the sort field, then direction */}
              <div className="flex items-center gap-1.5">

                <div className="relative">
                  <button onClick={() => { setIsFilterMenuOpen(!isFilterMenuOpen); setIsSortMenuOpen(false); }}
                    className="flex items-center gap-1.5 text-[12px] px-3 py-1.5 rounded-full"
                    style={activeFilterCount > 0 ? PILL_ACTIVE : PILL}>
                    <SlidersHorizontal size={11} />
                    <span>{activeFilterCount > 0 ? `סינון · ${activeFilterCount}` : 'סינון'}</span>
                  </button>
                  {isFilterMenuOpen && (
                    <>
                      <div className="fixed inset-0 z-10" onClick={() => setIsFilterMenuOpen(false)} />
                      <div className="absolute left-0 top-full mt-2 w-56 rounded-xl z-20 py-1.5 max-h-[45vh] overflow-y-auto animate-in fade-in zoom-in-95" style={{background:'#1e293b', border:'0.5px solid #334155'}}>
                        {[
                          { key: 'owner', title: 'של מי', items: [
                            { value: 'idan', label: 'עידן' },
                            { value: 'ofri', label: 'עופרי' },
                          ] },
                          { key: 'profitability', title: 'רווחיות', items: [
                            { value: 'profit', label: 'אחזקות רווחיות' },
                            { value: 'loss', label: 'אחזקות לא רווחיות' },
                          ] },
                          { key: 'platforms', title: 'פלטפורמה', items: filterOptions.platforms.map(v => ({ value: v, label: v })) },
                          { key: 'sectors', title: 'סקטור', items: filterOptions.sectors.map(v => ({ value: v, label: v })) },
                        ].filter(group => group.items.length > 0).map(group => (
                          <div key={group.key}>
                            <p className="px-4 pt-2 pb-1 text-[9px] uppercase tracking-wider" style={{color:'#64748b', fontWeight:400}}>{group.title}</p>
                            {group.items.map(item => {
                              const isSingle = SINGLE_CHOICE_FILTERS.includes(group.key);
                              const isActive = isSingle
                                ? filters[group.key] === item.value
                                : filters[group.key].includes(item.value);
                              return (
                                <button key={item.value}
                                  onClick={() => isSingle
                                    ? setFilters(prev => ({ ...prev, [group.key]: prev[group.key] === item.value ? null : item.value }))
                                    : toggleFilterValue(group.key, item.value)}
                                  className="w-full flex items-center justify-between gap-2 px-4 py-2 text-[12px]"
                                  style={{color: isActive ? '#3b82f6' : '#94a3b8', fontWeight: isActive ? 600 : 400}}>
                                  <span className="truncate">{item.label}</span>
                                  {isActive && <Check size={12} className="shrink-0" />}
                                </button>
                              );
                            })}
                          </div>
                        ))}
                        {activeFilterCount > 0 && (
                          <div className="mt-1 pt-1" style={{borderTop:'0.5px solid #334155'}}>
                            <button onClick={() => setFilters(NO_FILTERS)} className="w-full text-right px-4 py-2 text-[12px]" style={{color:'#ef4444', fontWeight:400}}>
                              נקה סינון
                            </button>
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>

                <div className="relative">
                  <button onClick={() => { setIsSortMenuOpen(!isSortMenuOpen); setIsFilterMenuOpen(false); }}
                    className="flex items-center gap-1.5 text-[12px] px-3 py-1.5 rounded-full" style={PILL}>
                    <ArrowUpDown size={11} /><span>{activeSort.short || activeSort.label}</span>
                  </button>
                  {isSortMenuOpen && (
                    <>
                      <div className="fixed inset-0 z-10" onClick={() => setIsSortMenuOpen(false)} />
                      <div className="absolute left-0 top-full mt-2 w-48 rounded-xl z-20 py-2 animate-in fade-in zoom-in-95" style={{background:'#1e293b', border:'0.5px solid #334155'}}>
                        {SORT_OPTIONS.map(option => (
                          <button key={option.id} onClick={() => { setSortBy(option.id); setIsSortMenuOpen(false); }}
                            className="w-full flex items-center justify-between gap-2 px-4 py-2 text-[12px]"
                            style={{color: sortBy === option.id ? '#3b82f6' : '#94a3b8', fontWeight: sortBy === option.id ? 600 : 400}}>
                            <span>{option.label}</span>
                            {sortBy === option.id && <Check size={12} className="shrink-0" />}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>

                <button onClick={() => setSortDir(sortDir === 'desc' ? 'asc' : 'desc')}
                  className="flex items-center justify-center px-2 py-1.5 rounded-full"
                  style={PILL} title={sortDirLabel} aria-label={sortDirLabel}>
                  {sortDir === 'desc' ? <ArrowDown size={13} /> : <ArrowUp size={13} />}
                </button>
              </div>
            </div>

            {holdings.length > 0 && (
              <div className="relative">
                <Search size={13} className="absolute top-1/2 -translate-y-1/2 right-3.5 pointer-events-none" style={{color:'#64748b'}} />
                <input type="text" value={search} onChange={e => setSearch(e.target.value)}
                  placeholder="חיפוש אחזקה"
                  className="w-full text-[12px] rounded-full py-2 pr-9 pl-9 outline-none placeholder:text-[#64748b]"
                  style={{background:'#111827', border:'0.5px solid #1e293b', color:'#cbd5e1'}} />
                {search && (
                  <button onClick={() => setSearch('')} aria-label="נקה חיפוש"
                    className="absolute top-1/2 -translate-y-1/2 left-3" style={{color:'#64748b'}}>
                    <X size={13} />
                  </button>
                )}
              </div>
            )}

            {holdings.length === 0 ? (
              <div className="rounded-[20px] p-8 text-center" style={{background:'#111827', border:'0.5px solid #1e293b'}}>
                <Briefcase size={32} className="mx-auto mb-3" style={{color:'#64748b'}} />
                <p className="text-sm mb-4" style={{color:'#94a3b8'}}>התיק שלך עדיין ריק.</p>
                <button onClick={() => setIsAdding(true)} className="px-6 py-2 rounded-full text-sm" style={{background:'#1e3a5f', color:'#3b82f6', fontWeight:500}}>הוסף נכס ראשון</button>
              </div>
            ) : searchedHoldings.length === 0 ? (
              <div className="rounded-[20px] p-8 text-center" style={{background:'#111827', border:'0.5px solid #1e293b'}}>
                <Filter size={28} className="mx-auto mb-3" style={{color:'#64748b'}} />
                <p className="text-sm mb-4" style={{color:'#94a3b8'}}>
                  {search.trim() ? 'אין אחזקות שתואמות לחיפוש.' : 'אין אחזקות שתואמות לסינון.'}
                </p>
                <button onClick={clearSearchAndFilters} className="px-6 py-2 rounded-full text-sm" style={{background:'#1e3a5f', color:'#3b82f6', fontWeight:500}}>{clearLabel}</button>
              </div>
            ) : (
              <div className="rounded-[20px] overflow-hidden" style={{background:'#111827', border:'0.5px solid #1e293b'}}>
                {searchedHoldings.map((h, idx) => {
                  const priceForCalc = h.currency === 'ILS' ? h.avgPrice / 100 : h.avgPrice;
                  const mData = marketData[h.symbol.trim().toUpperCase()] || { currentPrice: priceForCalc, dailyChangePct: 0 };
                  const currentPrice = mData.currentPrice;
                  const totalChangePct = priceForCalc > 0 ? ((currentPrice - priceForCalc) / priceForCalc) * 100 : 0;
                  const totalChangeAmt = (currentPrice - priceForCalc) * h.quantity;
                  const totalChangeAmtILS = h.currency === 'USD' ? totalChangeAmt * usdRate : totalChangeAmt;
                  const isProfit = totalChangePct >= 0;
                  const symbolCurrency = h.currency === 'USD' ? '$' : '₪';
                  const totalValueCurrency = h.quantity * currentPrice;
                  const totalValueILS = h.currency === 'USD' ? totalValueCurrency * usdRate : totalValueCurrency;
                  const dailyChangePct = mData.dailyChangePct || 0;
                  const prevPrice = currentPrice / (1 + dailyChangePct / 100);
                  const dailyChangeAmt = (currentPrice - prevPrice) * h.quantity;
                  const dailyChangeAmtILS = h.currency === 'USD' ? dailyChangeAmt * usdRate : dailyChangeAmt;
                  const isDailyProfit = dailyChangePct >= 0;
                  const isExpanded = expandedHoldingId === h.id;
                  const totalColor = totalChangePct === 0 ? '#94a3b8' : isProfit ? '#22c55e' : '#ef4444';
                  const dailyColor = dailyChangePct === 0 ? '#94a3b8' : isDailyProfit ? '#22c55e' : '#ef4444';
                  const dailyState = dailyChangeState(mData); // 'weekend' | 'closed' | 'live'

                  return (
                    <div key={h.id}
                      style={{borderTop: idx > 0 ? '0.5px solid #1a2332' : 'none'}}
                      className="cursor-pointer active:opacity-80 transition-opacity select-none"
                      onClick={() => setExpandedHoldingId(isExpanded ? null : h.id)}
                    >
                      {/* Main row */}
                      <div className="px-4 py-3 flex items-center gap-3">
                        {/* Left: symbol + desc */}
                        <div className="flex flex-col min-w-0 w-[22%]">
                          <span className="text-[12px] leading-tight truncate" style={{fontWeight:500, color:'#cbd5e1', letterSpacing:'-0.2px'}}>{h.symbol}</span>
                          <span className="text-[9px] leading-tight truncate mt-0.5" style={{color:'#4a6080', fontWeight:400}}>{h.note || h.sector}</span>
                        </div>

                        {/* Center: worth + price */}
                        <div className="flex flex-col items-center flex-1 min-w-0">
                          <span className="text-[13px] leading-tight" style={{fontWeight:500, color:'#cbd5e1', letterSpacing:'-0.3px'}} dir="ltr">₪{totalValueILS.toLocaleString(undefined, { maximumFractionDigits: 0 })}</span>
                          <span className="text-[9px] mt-0.5" style={{color:'#4a6080', fontWeight:400}} dir="ltr">{symbolCurrency}{currentPrice.toLocaleString(undefined, { maximumFractionDigits: 2 })} נוכחי</span>
                        </div>

                        {/* Right: stats with dividers */}
                        <div className="flex items-center gap-2.5 shrink-0">
                          <div className="w-px h-7" style={{background:'#1e293b'}} />
                          <div className="flex flex-col items-center" style={{minWidth:'44px'}}>
                            <span className="text-[8px] uppercase tracking-wider mb-1" style={{color:'#64748b', fontWeight:400}}>יומי</span>
                            <span className="text-[11px] leading-none" style={{fontWeight:500, color: dailyState === 'weekend' ? '#334155' : dailyState === 'closed' ? '#94a3b8' : dailyColor, direction:'ltr'}}>{dailyState === 'weekend' ? '—' : dailyState === 'closed' ? '0.00%' : dailyChangePct === 0 ? '0.00%' : `${isDailyProfit ? '+' : '−'}${Math.abs(dailyChangePct).toFixed(2)}%`}</span>
                            <span className="text-[8px] mt-0.5" style={{color: dailyState === 'weekend' ? '#334155' : dailyState === 'closed' ? '#94a3b8' : dailyColor, fontWeight:400, direction:'ltr'}}>{dailyState === 'weekend' ? '' : dailyState === 'closed' ? '₪0' : dailyChangePct === 0 ? '₪0' : `${isDailyProfit ? '+' : '−'}₪${Math.abs(dailyChangeAmtILS).toLocaleString(undefined, { maximumFractionDigits: 0 })}`}</span>
                          </div>
                          <div className="w-px h-7" style={{background:'#1e293b'}} />
                          <div className="flex flex-col items-center" style={{minWidth:'44px'}}>
                            <span className="text-[8px] uppercase tracking-wider mb-1" style={{color:'#64748b', fontWeight:400}}>סה״כ</span>
                            <span className="text-[11px] leading-none" style={{fontWeight:500, color: totalColor, direction:'ltr'}}>{totalChangePct === 0 ? '0.0%' : `${isProfit ? '+' : '−'}${Math.abs(totalChangePct).toFixed(1)}%`}</span>
                            <span className="text-[8px] mt-0.5" style={{color: totalColor, fontWeight:400, direction:'ltr'}}>{totalChangePct === 0 ? '₪0' : `${isProfit ? '+' : '−'}₪${Math.abs(totalChangeAmtILS).toLocaleString(undefined, { maximumFractionDigits: 0 })}`}</span>
                          </div>
                        </div>
                      </div>

                      {/* Expanded section */}
                      {isExpanded && (
                        <div className="px-4 pb-3 animate-in fade-in slide-in-from-top-1 duration-200" style={{borderTop:'0.5px solid #1a2332'}}>
                          <div className="flex items-center gap-2 pt-2.5 text-[10px]" style={{color:'#94a3b8'}}>
                            <span className="px-2 py-1 rounded-lg" style={{background:'#1a2332'}}>כמות: <strong style={{color:'#94a3b8', fontWeight:500}}>{h.quantity}</strong></span>
                            <span className="px-2 py-1 rounded-lg" style={{background:'#1a2332'}}>קניה: <strong style={{color:'#94a3b8', fontWeight:500}} dir="ltr">{symbolCurrency}{priceForCalc.toLocaleString(undefined, { maximumFractionDigits: 2 })}</strong></span>
                            <span className="px-2 py-1 rounded-lg flex items-center gap-1" style={{background:'#1a2332'}}>
                              <Briefcase size={9} />{h.platform}
                            </span>
                          </div>
                          
                          {/* Sparkline - 7 day trend */}
                          <div className="mt-3">
                            <Sparkline symbol={h.symbol.trim().toUpperCase()} />
                          </div>
                          
                          <div className="flex items-center justify-between gap-2 mt-3">
                            <button 
                              onClick={(e) => { 
                                e.stopPropagation(); 
                                setAlertForm({ symbol: h.symbol.trim().toUpperCase(), type: 'below', targetPrice: '' });
                                setActiveTab('alerts');
                              }}
                              className="px-3 py-1.5 text-[11px] rounded-lg flex items-center gap-1.5 transition-colors"
                              style={{background:'#1a2332', color:'#f59e0b', fontWeight:400}}>
                              <Bell size={10} />התראה
                            </button>
                            <div className="flex items-center gap-2">
                              <button onClick={(e) => { e.stopPropagation(); openEditModal(h); setExpandedHoldingId(null); }}
                                className="px-3 py-1.5 text-[11px] rounded-lg flex items-center gap-1.5 transition-colors"
                                style={{background:'#1a2332', color:'#64748b', fontWeight:400}}>
                                <Edit2 size={10} />עריכה
                              </button>
                              <button onClick={(e) => { e.stopPropagation(); deleteHolding(h.id); }}
                                className="px-3 py-1.5 text-[11px] rounded-lg flex items-center gap-1.5 transition-colors"
                                style={{background:'#1a2332', color:'#64748b', fontWeight:400}}>
                                <Trash2 size={10} />מחיקה
                              </button>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Last updated timestamp */}
            {marketData._lastUpdated && (
              <p className="text-center text-[10px] pb-1" style={{color:'#334155'}}>
                עודכן לאחרונה: {new Date(marketData._lastUpdated).toLocaleDateString('he-IL', { day: '2-digit', month: '2-digit' })} {new Date(marketData._lastUpdated).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })}
              </p>
            )}
          </div>
        )}

        {activeTab === 'stats' && (
          <div className="space-y-4 animate-in fade-in duration-300">
            <h2 className="text-xl font-black text-white mb-2">תובנות ופילוחים</h2>
            
            {/* Geographic Exposure */}
            <div className="bg-white p-6 rounded-[24px] shadow-sm border border-slate-100">
              <h3 className="font-bold text-slate-600 mb-4 flex items-center gap-2"><Globe size={18} /> חשיפה גיאוגרפית</h3>
              <div className="h-4 w-full flex rounded-full overflow-hidden mb-4 shadow-inner bg-slate-100">
                <div style={{ width: `${stats.geoForeign}%` }} className="bg-blue-500 h-full transition-all"></div>
                <div style={{ width: `${stats.geoLocal}%` }} className="bg-orange-400 h-full transition-all"></div>
              </div>
              <div className="flex justify-between">
                <div>
                  <div className="flex items-center gap-2 text-sm font-bold text-slate-800 mb-1">
                    <div className="w-2 h-2 rounded-full bg-blue-500"></div> מניות חו"ל
                  </div>
                  <p className="text-xs text-slate-500">{stats.geoForeign.toFixed(1)}% מבוסס מט"ח</p>
                </div>
                <div className="text-left">
                  <div className="flex items-center justify-end gap-2 text-sm font-bold text-slate-800 mb-1">
                    ישראל <div className="w-2 h-2 rounded-full bg-orange-400"></div>
                  </div>
                  <p className="text-xs text-slate-500">{stats.geoLocal.toFixed(1)}% מבוסס שקלי</p>
                </div>
              </div>
            </div>
            
            {/* Sector Donut */}
            <div className="bg-white p-6 rounded-[24px] shadow-sm border border-slate-100">
              <h3 className="font-bold text-slate-600 mb-4 flex items-center gap-2"><PieChart size={18} /> פיזור סקטוריאלי</h3>
              {holdings.length > 0 ? (
                <>
                  <div className="relative">
                    {renderDonutChart()}
                    <div className="absolute inset-0 flex items-center justify-center flex-col pointer-events-none">
                      <span className="text-3xl font-black text-slate-800">{stats.sectorStats.length}</span>
                      <span className="text-[10px] text-slate-400 font-bold uppercase">סקטורים</span>
                    </div>
                  </div>
                  <div className="mt-6 space-y-2">
                    {stats.sectorStats.map(s => (
                      <div key={s.name} className="flex items-center justify-between text-sm">
                        <div className="flex items-center gap-2">
                          <div className="w-3 h-3 rounded-full" style={{ backgroundColor: s.color }}></div>
                          <span className="font-bold text-slate-700">{s.name}</span>
                        </div>
                        <div className="font-medium text-slate-500">
                          ₪{s.value.toLocaleString(undefined, { maximumFractionDigits: 0 })} <span className="text-slate-300 mx-1">|</span> {s.percentage.toFixed(1)}%
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <p className="text-center text-slate-400 py-8">אין נתונים להצגה</p>
              )}
            </div>
            
            {/* Performance Chart */}
            <PerformanceChart />
            
            {/* TWR/IRR Stats */}
            {advancedStats && (
              <div className="bg-white p-4 rounded-[24px] shadow-sm border border-slate-100">
                <h3 className="font-bold text-slate-600 mb-3 text-sm">תשואה מתקדמת</h3>
                <div className="grid grid-cols-2 gap-4">
                  <div className="bg-slate-50 rounded-xl p-3">
                    <div className="text-[10px] text-slate-500 mb-1">תשואה שנתית (IRR)</div>
                    <div className="text-lg font-black" style={{color: advancedStats.irr >= 0 ? '#22c55e' : '#ef4444'}}>
                      {advancedStats.irr >= 0 ? '+' : ''}{advancedStats.irr.toFixed(1)}%
                    </div>
                  </div>
                  <div className="bg-slate-50 rounded-xl p-3">
                    <div className="text-[10px] text-slate-500 mb-1">תשואה כוללת ({advancedStats.days} ימים)</div>
                    <div className="text-lg font-black" style={{color: advancedStats.twr >= 0 ? '#22c55e' : '#ef4444'}}>
                      {advancedStats.twr >= 0 ? '+' : ''}{advancedStats.twr.toFixed(1)}%
                    </div>
                  </div>
                </div>
              </div>
            )}
            
            {/* Correlation Heatmap */}
            <CorrelationHeatmap />
          </div>
        )}

        {activeTab === 'alerts' && (
          <div className="space-y-4 animate-in fade-in duration-300">
            <h2 className="text-xl font-black text-white mb-2">התראות מחיר</h2>

            <div className="bg-blue-950/40 border border-blue-800/50 rounded-[20px] p-4 text-[12px] leading-relaxed text-blue-100">
              <p className="font-bold mb-2 flex items-center gap-2">
                <Bell size={14} className="text-yellow-400" /> איך ההתראות עובדות?
              </p>
              <ul className="space-y-1.5 text-blue-200/90 list-disc list-inside">
                <li>המערכת בודקת מחירים בכל רענון — ידני (↻) או אוטומטי (בהגדרות)</li>
                <li>כשמניה מגיעה ליעד — מופיעה <strong className="text-yellow-300">הודעה צהובה בראש המסך</strong></li>
                {settings.telegramEnabled && settings.telegramChatId ? (
                  <li>בנוסף — נשלחת <strong className="text-yellow-300">הודעה לטלגרם</strong> (גם כשהאפליקציה סגורה, בזמן רענון)</li>
                ) : (
                  <li>לקבלת הודעות בטלגרם — הגדר בוט בהגדרות (⚙️)</li>
                )}
                <li>ההתראה נשמרת גם ב"היסטוריית התראות" למטה</li>
              </ul>
            </div>

            {triggeredAlerts.length > 0 && (
              <div className="bg-yellow-500 text-black rounded-[20px] p-4 space-y-2">
                <p className="font-bold flex items-center gap-2">
                  <AlertTriangle size={16} /> התראות שהופעלו עכשיו
                </p>
                {triggeredAlerts.map(alert => (
                  <div key={alert.id} className="text-sm flex justify-between items-start gap-2">
                    <span>
                      {alert.symbol} {alert.type === 'below' ? 'ירד מתחת' : 'עלה מעל'} ל-
                      {alert.currency === 'USD' ? '$' : '₪'}{alert.targetPrice}
                      {' '}(נוכחי: {alert.currency === 'USD' ? '$' : '₪'}{alert.currentPrice?.toFixed(2)})
                    </span>
                    <button onClick={() => dismissTriggeredAlert(alert.id)} className="p-1 shrink-0">
                      <X size={16} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            
            {/* Add Alert Form */}
            <div className="bg-gradient-to-br from-slate-800 to-slate-900 rounded-[24px] p-5 border border-slate-700/50">
              <h3 className="font-bold text-white mb-4 flex items-center gap-2">
                <Bell size={18} className="text-yellow-400" /> הוסף התראה חדשה
              </h3>
              
              <div className="space-y-3">
                <select
                  value={alertForm.symbol}
                  onChange={e => setAlertForm({...alertForm, symbol: e.target.value})}
                  className="w-full bg-slate-700 border border-slate-600 rounded-xl p-3 text-white font-medium"
                >
                  <option value="">בחר מניה...</option>
                  {holdings.map(h => (
                    <option key={h.id} value={h.symbol.trim().toUpperCase()}>
                      {h.symbol} {h.note ? `(${h.note})` : ''}
                    </option>
                  ))}
                </select>
                
                <div className="flex gap-2">
                  <button
                    onClick={() => setAlertForm({...alertForm, type: 'below'})}
                    className={`flex-1 py-3 rounded-xl font-bold transition-all ${alertForm.type === 'below' ? 'bg-red-500 text-white' : 'bg-slate-700 text-slate-400'}`}
                  >
                    יורד מתחת ל-
                  </button>
                  <button
                    onClick={() => setAlertForm({...alertForm, type: 'above'})}
                    className={`flex-1 py-3 rounded-xl font-bold transition-all ${alertForm.type === 'above' ? 'bg-green-500 text-white' : 'bg-slate-700 text-slate-400'}`}
                  >
                    עולה מעל
                  </button>
                </div>
                
                <input
                  type="number"
                  step="any"
                  placeholder="מחיר יעד"
                  value={alertForm.targetPrice}
                  onChange={e => setAlertForm({...alertForm, targetPrice: e.target.value})}
                  className="w-full bg-slate-700 border border-slate-600 rounded-xl p-3 text-white font-medium"
                />
                
                <button 
                  onClick={addAlert}
                  disabled={!alertForm.symbol || !alertForm.targetPrice}
                  className="w-full bg-yellow-500 text-black font-black py-3.5 rounded-xl active:scale-95 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  הוסף התראה
                </button>
              </div>
            </div>
            
            {/* Active Alerts */}
            {alerts.filter(a => a.active).length > 0 && (
              <div className="bg-white rounded-[24px] p-5 shadow-sm border border-slate-100">
                <h3 className="font-bold text-slate-700 mb-4">התראות פעילות</h3>
                <div className="space-y-2">
                  {alerts.filter(a => a.active).map(alert => {
                    const currentPrice = marketData[alert.symbol]?.currentPrice;
                    const progress = currentPrice && alert.targetPrice 
                      ? alert.type === 'below' 
                        ? ((currentPrice - alert.targetPrice) / currentPrice * 100)
                        : ((alert.targetPrice - currentPrice) / alert.targetPrice * 100)
                      : 0;
                    
                    return (
                      <div key={alert.id} className="flex items-center justify-between bg-slate-50 rounded-xl p-3">
                        <div className="flex-1">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-slate-800">{alert.symbol}</span>
                            <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${alert.type === 'below' ? 'bg-red-100 text-red-600' : 'bg-green-100 text-green-600'}`}>
                              {alert.type === 'below' ? '↓' : '↑'} {alert.currency === 'USD' ? '$' : '₪'}{alert.targetPrice}
                            </span>
                          </div>
                          {currentPrice && (
                            <div className="text-[10px] text-slate-500 mt-1">
                              נוכחי: {alert.currency === 'USD' ? '$' : '₪'}{currentPrice.toFixed(2)}
                              {progress > 0 && ` | ${Math.abs(progress).toFixed(1)}% עד ליעד`}
                            </div>
                          )}
                        </div>
                        <button onClick={() => deleteAlert(alert.id)} className="p-2 text-red-400 hover:bg-red-50 rounded-lg">
                          <Trash2 size={16} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
            
            {/* Triggered Alerts History */}
            {alerts.filter(a => !a.active && a.triggeredAt).length > 0 && (
              <div className="bg-slate-100 rounded-[24px] p-5">
                <h3 className="font-bold text-slate-600 mb-3 text-sm">היסטוריית התראות</h3>
                <div className="space-y-2">
                  {alerts.filter(a => !a.active && a.triggeredAt).slice(0, 5).map(alert => (
                    <div key={alert.id} className="flex items-center justify-between text-sm text-slate-500">
                      <span>{alert.symbol} {alert.type === 'below' ? '↓' : '↑'} {alert.targetPrice}</span>
                      <span className="text-[10px]">{new Date(alert.triggeredAt).toLocaleDateString('he-IL')}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            
            {alerts.length === 0 && (
              <div className="bg-slate-800 rounded-[24px] p-8 text-center">
                <Bell size={40} className="mx-auto mb-4 text-slate-600" />
                <p className="text-slate-400 mb-2">אין התראות פעילות</p>
                <p className="text-slate-500 text-sm">הוסף התראה כדי לקבל עדכון כשמניה מגיעה למחיר יעד</p>
              </div>
            )}
          </div>
        )}

        {activeTab === 'ai' && (
          <div className="space-y-4 animate-in fade-in duration-300">
            {/* Analysis prompt card */}
            <div className="bg-gradient-to-br from-slate-800 to-slate-900 rounded-[28px] p-6 text-white shadow-xl border border-slate-700/50">
              <div className="flex items-center gap-3 mb-3">
                <div className="p-3 bg-white/10 rounded-2xl backdrop-blur-md">
                  <BrainCircuit size={26} className="text-blue-300" />
                </div>
                <div>
                  <h2 className="text-lg font-black">יועץ AI אישי</h2>
                  <p className="text-slate-300 text-xs">ניתוח תיק ההשקעות שלך</p>
                </div>
              </div>
              <p className="text-sm text-slate-300 leading-relaxed mb-5">
                המערכת תייצר פקודה מושלמת עם כל נתוני התיק. העתק והדבק ב-ChatGPT או ב-Gemini לקבלת ניתוח מעמיק.
              </p>
              <button
                onClick={generateAiPrompt}
                disabled={holdings.length === 0}
                className="w-full bg-blue-500 text-white font-bold py-3.5 rounded-2xl flex items-center justify-center gap-2 active:scale-95 transition-all disabled:opacity-70 shadow-lg"
              >
                <Sparkles size={18} />
                צור פקודה לניתוח תיק
              </button>
            </div>

            {/* News prompt card */}
            <div className="bg-gradient-to-br from-slate-800 to-slate-900 rounded-[28px] p-6 text-white shadow-xl border border-slate-700/50">
              <div className="flex items-center gap-3 mb-3">
                <div className="p-3 bg-white/10 rounded-2xl backdrop-blur-md">
                  <Newspaper size={26} className="text-blue-300" />
                </div>
                <div>
                  <h2 className="text-lg font-black">סריקת עדכונים</h2>
                  <p className="text-slate-300 text-xs">עדכונים על המניות שלך</p>
                </div>
              </div>
              <p className="text-sm text-slate-300 leading-relaxed mb-5">
                קבל סריקת עדכונים על כל המניות בתיקך — אירועים, התפתחויות, אזהרות, ומה לעקוב אחריו.
              </p>
              <button
                onClick={generateNewsPrompt}
                disabled={holdings.length === 0}
                className="w-full bg-blue-500 text-white font-bold py-3.5 rounded-2xl flex items-center justify-center gap-2 active:scale-95 transition-all disabled:opacity-70 shadow-lg"
              >
                <Newspaper size={18} />
                צור פקודה לסריקת עדכונים
              </button>
            </div>

            {/* Generated prompt output */}
            {generatedPrompt && (
              <div className="space-y-3 animate-in slide-in-from-bottom-8 duration-500">
                <div className="bg-white p-5 rounded-[24px] shadow-sm border border-slate-200">
                  <div className="flex items-center justify-between mb-3 border-b border-slate-100 pb-3">
                    <h3 className="text-sm font-bold text-slate-700 flex items-center gap-2">
                      {promptType === 'news'
                        ? <><Newspaper size={15} className="text-amber-500" /> פקודת חדשות מוכנה:</>
                        : <><PencilLine size={15} className="text-indigo-500" /> פקודת ניתוח מוכנה:</>
                      }
                    </h3>
                    <button
                      onClick={copyToClipboard}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${isCopied ? 'bg-green-100 text-green-700' : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100'}`}
                    >
                      {isCopied ? <CheckCircle2 size={13} /> : <Copy size={13} />}
                      {isCopied ? 'הועתק!' : 'העתק'}
                    </button>
                  </div>
                  <div className="bg-slate-50 rounded-xl p-4 text-sm text-slate-600 whitespace-pre-wrap font-medium leading-relaxed max-h-[35vh] overflow-y-auto" dir="rtl">
                    {generatedPrompt}
                  </div>
                  <button
                    onClick={copyToClipboard}
                    className={`w-full mt-4 flex items-center justify-center gap-2 py-3.5 rounded-xl font-bold transition-all ${isCopied ? 'bg-green-500 text-white' : 'bg-slate-900 text-white hover:bg-slate-800'}`}
                  >
                    {isCopied ? <CheckCircle2 size={18} /> : <Copy size={18} />}
                    {isCopied ? 'הועתק ללוח!' : 'העתק והדבק ב-ChatGPT'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      <nav className="fixed bottom-0 left-0 w-full pt-2 px-6 z-30" style={{background:'#0d1117', borderTop:'0.5px solid #1e293b', paddingBottom: 'max(env(safe-area-inset-bottom), 12px)'}}>
        <div className="max-w-md mx-auto flex justify-between items-center">
          <button onClick={() => setActiveTab('home')} className="flex flex-col items-center gap-1 p-2">
            <Wallet size={20} style={{color: activeTab === 'home' ? '#3b82f6' : '#64748b'}} />
            <span className="text-[9px]" style={{fontWeight:500, color: activeTab === 'home' ? '#3b82f6' : '#64748b'}}>התיק</span>
          </button>
          <button onClick={() => setActiveTab('stats')} className="flex flex-col items-center gap-1 p-2">
            <PieChart size={20} style={{color: activeTab === 'stats' ? '#3b82f6' : '#64748b'}} />
            <span className="text-[9px]" style={{fontWeight:500, color: activeTab === 'stats' ? '#3b82f6' : '#64748b'}}>תובנות</span>
          </button>
          <button onClick={() => setActiveTab('alerts')} className="flex flex-col items-center gap-1 p-2 relative">
            <Bell size={20} style={{color: activeTab === 'alerts' ? '#3b82f6' : '#64748b'}} />
            {alerts.filter(a => a.active).length > 0 && (
              <span className="absolute -top-0.5 -right-0.5 w-4 h-4 bg-red-500 text-white text-[8px] font-bold rounded-full flex items-center justify-center">
                {alerts.filter(a => a.active).length}
              </span>
            )}
            <span className="text-[9px]" style={{fontWeight:500, color: activeTab === 'alerts' ? '#3b82f6' : '#64748b'}}>התראות</span>
          </button>
          <button onClick={() => setActiveTab('ai')} className="flex flex-col items-center gap-1 p-2">
            <BrainCircuit size={20} style={{color: activeTab === 'ai' ? '#3b82f6' : '#64748b'}} />
            <span className="text-[9px]" style={{fontWeight:500, color: activeTab === 'ai' ? '#3b82f6' : '#64748b'}}>AI</span>
          </button>
        </div>
      </nav>

      {/* Settings Modal */}
      {isSettingsOpen && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-sm rounded-[32px] p-6 shadow-2xl animate-in zoom-in-95 duration-200 max-h-[85vh] flex flex-col">
            <div className="flex justify-between items-center mb-6 flex-shrink-0">
              <h3 className="text-xl font-extrabold text-slate-800 flex items-center gap-2">
                <Settings size={24} className="text-blue-500" /> הגדרות API
              </h3>
              <button onClick={() => setIsSettingsOpen(false)} className="p-2 bg-slate-100 rounded-full text-slate-500 active:scale-90"><X size={20} /></button>
            </div>
            <form onSubmit={handleSaveSettings} className="space-y-5 pb-2 overflow-y-auto flex-1">
              <div>
                <label className="text-[12px] font-bold text-slate-800 uppercase tracking-wider mb-2 block text-blue-600">
                  מפתח למניות ארה״ב (Finnhub) 🇺🇸
                </label>
                <input
                  placeholder="הדבק כאן מפתח API של Finnhub"
                  className="w-full bg-blue-50 border border-blue-200 rounded-2xl px-4 py-3.5 outline-none focus:ring-2 focus:ring-blue-500 font-bold text-sm"
                  value={settings.finnhubKey || ''}
                  onChange={e => setSettings({ ...settings, finnhubKey: e.target.value.trim() })}
                />
                <p className="text-[11px] text-slate-500 mt-2 font-medium leading-relaxed">
                  חיבור ישיר ומהיר למניות ארה"ב (דולריות). <a href="https://finnhub.io/register" target="_blank" rel="noreferrer" className="text-blue-600 underline font-bold">הרשמה בחינם</a>.
                  <br/><br/>
                  <b>ומה עם מניות ותעודות סל מישראל?</b> לא צריך מפתח! המערכת תשאב אותן עבורך בחינם לגמרי ובאופן אוטומטי.
                </p>
              </div>

              <div className="border-t border-slate-200 pt-5">
                <label className="text-[12px] font-bold text-slate-800 uppercase tracking-wider mb-3 block text-green-600">
                  רענון אוטומטי
                </label>
                <div className="flex items-center justify-between bg-green-50 border border-green-200 rounded-2xl px-4 py-3">
                  <span className="text-sm font-bold text-slate-700">עדכן מחירים אוטומטית</span>
                  <button
                    type="button"
                    onClick={() => setSettings({ ...settings, autoRefresh: !settings.autoRefresh })}
                    className={`relative w-14 h-7 rounded-full transition-colors ${settings.autoRefresh ? 'bg-green-500' : 'bg-slate-300'}`}
                  >
                    <span className={`absolute top-0.5 w-6 h-6 bg-white rounded-full shadow transition-transform ${settings.autoRefresh ? 'translate-x-7' : 'translate-x-0.5'}`} />
                  </button>
                </div>
                {settings.autoRefresh && (
                  <div className="mt-3">
                    <label className="text-[11px] font-bold text-slate-500 mb-2 block">תדירות עדכון (דקות)</label>
                    <div className="flex gap-2">
                      {[1, 2, 5, 10, 15].map(mins => (
                        <button
                          key={mins}
                          type="button"
                          onClick={() => setSettings({ ...settings, refreshInterval: mins })}
                          className={`flex-1 py-2.5 rounded-xl text-sm font-black transition-all ${settings.refreshInterval === mins ? 'bg-green-500 text-white shadow-md' : 'bg-slate-100 text-slate-600'}`}
                        >
                          {mins}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="border-t border-slate-200 pt-5">
                <label className="text-[12px] font-bold text-slate-800 uppercase tracking-wider mb-3 block text-sky-600">
                  התראות טלגרם
                </label>
                <div className="flex items-center justify-between bg-sky-50 border border-sky-200 rounded-2xl px-4 py-3 mb-3">
                  <span className="text-sm font-bold text-slate-700">שלח התראות לטלגרם</span>
                  <button
                    type="button"
                    onClick={() => setSettings({ ...settings, telegramEnabled: !settings.telegramEnabled })}
                    className={`relative w-14 h-7 rounded-full transition-colors ${settings.telegramEnabled ? 'bg-sky-500' : 'bg-slate-300'}`}
                  >
                    <span className={`absolute top-0.5 w-6 h-6 bg-white rounded-full shadow transition-transform ${settings.telegramEnabled ? 'translate-x-7' : 'translate-x-0.5'}`} />
                  </button>
                </div>

                {settings.telegramEnabled && (
                  <div className="space-y-3 bg-sky-50/50 border border-sky-100 rounded-2xl p-4">
                    <p className="text-[11px] text-slate-600 leading-relaxed">
                      <b>הגדרה חד-פעמית:</b><br/>
                      1. פתח <a href="https://t.me/BotFather" target="_blank" rel="noreferrer" className="text-sky-600 underline">@BotFather</a> בטלגרם → /newbot → העתק Token<br/>
                      2. שלח <b>/start</b> לבוט שיצרת<br/>
                      3. הדבק Token למטה ולחץ "מצא Chat ID"
                    </p>
                    <input
                      placeholder="Bot Token (מ-BotFather)"
                      className="w-full bg-white border border-sky-200 rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-sky-400 font-mono text-xs"
                      value={settings.telegramBotToken || ''}
                      onChange={e => setSettings({ ...settings, telegramBotToken: e.target.value.trim() })}
                    />
                    <div className="flex gap-2">
                      <input
                        placeholder="Chat ID"
                        className="flex-1 bg-white border border-sky-200 rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-sky-400 font-mono text-xs"
                        value={settings.telegramChatId || ''}
                        onChange={e => setSettings({ ...settings, telegramChatId: e.target.value.trim() })}
                      />
                      <button
                        type="button"
                        onClick={fetchTelegramChatId}
                        className="px-3 py-2 bg-sky-500 text-white text-xs font-bold rounded-xl whitespace-nowrap active:scale-95"
                      >
                        מצא Chat ID
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={testTelegram}
                      disabled={!settings.telegramBotToken || !settings.telegramChatId}
                      className="w-full py-2.5 bg-white border border-sky-300 text-sky-700 text-sm font-bold rounded-xl disabled:opacity-50"
                    >
                      שלח הודעת בדיקה
                    </button>
                    {telegramSetupMsg && (
                      <p className={`text-[11px] font-medium ${telegramSetupMsg.includes('נשלח') || telegramSetupMsg.includes('נמצא') ? 'text-green-600' : 'text-slate-500'}`}>
                        {telegramSetupMsg}
                      </p>
                    )}
                  </div>
                )}
              </div>

              <button type="submit" className="w-full bg-slate-900 text-white font-black text-lg py-3.5 rounded-2xl shadow-xl active:scale-95 transition-all mt-4">
                שמור ועדכן מחירים
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Add / Edit Holding Bottom Sheet */}
      {isAdding && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-50 flex items-end justify-center">
          <div className="bg-white w-full max-w-md rounded-t-[32px] p-6 shadow-2xl animate-in slide-in-from-bottom-full duration-300 max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-6 sticky top-0 bg-white z-10 py-2">
              <h3 className="text-xl font-extrabold text-slate-800">{editingId ? 'עריכת נכס' : 'הוספת נכס חדש'}</h3>
              <button onClick={handleCloseModal} className="p-2 bg-slate-100 rounded-full text-slate-500 active:scale-90"><X size={20} /></button>
            </div>

            <form onSubmit={handleAddHolding} className="space-y-5 pb-8">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1.5 block">סימול מניה</label>
                  <input required placeholder="AAPL" className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-4 py-3.5 outline-none focus:ring-2 focus:ring-blue-500 font-bold"
                    value={formData.symbol} onChange={e => setFormData({ ...formData, symbol: e.target.value.toUpperCase() })} />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1.5 block">מטבע קניה</label>
                  <div className="flex bg-slate-100 rounded-2xl p-1">
                    {['USD', 'ILS'].map(curr => (
                      <button key={curr} type="button" onClick={() => setFormData({ ...formData, currency: curr })}
                        className={`flex-1 py-2.5 rounded-xl text-sm font-black transition-all ${formData.currency === curr ? 'bg-white shadow-sm text-blue-600' : 'text-slate-400'}`}>
                        {curr === 'USD' ? '$ USD' : '₪ ILS'}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1.5 block">סקטור</label>
                <div className="flex flex-wrap gap-2">
                  {sectors.map(s => (
                    <button key={s} type="button" onClick={() => setFormData({ ...formData, sector: s })}
                      className={`px-4 py-2 rounded-full text-xs font-bold transition-all ${formData.sector === s ? 'bg-slate-800 text-white shadow-md' : 'bg-white border border-slate-200 text-slate-500'}`}>
                      {s}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1.5 block">כמות</label>
                  <input required type="number" step="any" placeholder="0.00" className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-4 py-3.5 outline-none focus:ring-2 focus:ring-blue-500 font-bold"
                    value={formData.quantity} onChange={e => setFormData({ ...formData, quantity: e.target.value })} />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1.5 block">מחיר ממוצע {formData.currency === 'ILS' ? '(באגורות)' : ''}</label>
                  <input required type="number" step="any" placeholder="0.00" className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-4 py-3.5 outline-none focus:ring-2 focus:ring-blue-500 font-bold"
                    value={formData.avgPrice} onChange={e => setFormData({ ...formData, avgPrice: e.target.value })} />
                </div>
              </div>

              {/* Manual price override — only for numeric ILS stocks */}
              {formData.currency === 'ILS' && /^\d+$/.test(formData.symbol.trim()) && (
                <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4">
                  <label className="text-[11px] font-bold text-amber-700 uppercase tracking-wider mb-1.5 block flex items-center gap-1.5">
                    <PencilLine size={12} /> עדכון מחיר נוכחי ידני (₪)
                  </label>
                  <p className="text-[10px] text-amber-600 mb-2.5 font-medium">לתעודות סל ומדדים עם מזהה מספרי — עדכן כאן את המחיר הנוכחי בשקלים.</p>
                  <div className="flex gap-2">
                    <input
                      type="number" step="any" placeholder="לדוגמה: 32.15"
                      className="flex-1 bg-white border border-amber-300 rounded-xl px-3 py-2.5 outline-none focus:ring-2 focus:ring-amber-400 font-bold text-sm"
                      value={manualPriceInput}
                      onChange={e => setManualPriceInput(e.target.value)}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const tempHolding = { symbol: formData.symbol, currency: formData.currency };
                        saveManualPrice(tempHolding, manualPriceInput);
                      }}
                      className="px-4 py-2.5 bg-amber-500 text-white font-bold rounded-xl text-sm active:scale-95 transition-all whitespace-nowrap"
                    >
                      עדכן מחיר
                    </button>
                  </div>
                  {manualPriceInput && marketData[formData.symbol.trim().toUpperCase()]?.manualOverride && (
                    <p className="text-[10px] text-green-600 font-bold mt-1.5 flex items-center gap-1">
                      <CheckCircle2 size={10} /> מחיר עודכן בהצלחה
                    </p>
                  )}
                </div>
              )}

              <div>
                <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1.5 block">פלטפורמה (ברוקר)</label>
                <select className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-4 py-3.5 outline-none font-bold text-slate-700"
                  value={formData.platform} onChange={e => setFormData({ ...formData, platform: e.target.value })}>
                  <option>IBI SMART</option>
                  <option>IBI Trade</option>
                  <option>OneZero</option>
                </select>
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1.5 block">הערה / שם (אופציונלי)</label>
                <input placeholder="לדוגמה: מחקה S&P 500" className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-4 py-3.5 outline-none focus:ring-2 focus:ring-blue-500 font-bold"
                  value={formData.note || ''} onChange={e => setFormData({ ...formData, note: e.target.value })} />
              </div>

              <button type="submit" className="w-full bg-blue-600 text-white font-black text-lg py-4 rounded-2xl shadow-xl shadow-blue-200 active:scale-95 transition-all mt-4">
                {editingId ? 'שמור שינויים' : 'הוסף נכס לתיק'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default App;
