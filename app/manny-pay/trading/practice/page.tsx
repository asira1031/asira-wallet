"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";

type Asset = "BTC" | "ETH" | "USDT" | "BNB" | "XRP";
type Prices = Record<Asset, number>;
type Positions = Partial<Record<Asset, number>>;
type Trade = {
  id: string;
  side: "Buy" | "Sell";
  asset: Asset;
  phpAmount: number;
  units: number;
  price: number;
  createdAt: string;
};

const FALLBACK_PRICES: Prices = {
  BTC: 6000000,
  ETH: 220000,
  USDT: 58,
  BNB: 35000,
  XRP: 35,
};

const ASSETS: Array<{ symbol: Asset; name: string; color: string }> = [
  { symbol: "BTC", name: "Bitcoin", color: "bg-[#f7931a]" },
  { symbol: "ETH", name: "Ethereum", color: "bg-[#627eea]" },
  { symbol: "USDT", name: "Tether", color: "bg-[#26a17b]" },
  { symbol: "BNB", name: "BNB", color: "bg-[#f3ba2f]" },
  { symbol: "XRP", name: "XRP", color: "bg-[#23292f]" },
];

const CASH_KEY = "manny_pay_paper_trading_cash";
const POSITIONS_KEY = "manny_pay_paper_trading_positions";
const TRADES_KEY = "manny_pay_paper_trades";
const DEFAULT_CASH = 100000;

function php(value: number) {
  return value.toLocaleString("en-PH", {
    style: "currency",
    currency: "PHP",
    minimumFractionDigits: 2,
  });
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(key);
    return value ? (JSON.parse(value) as T) : fallback;
  } catch {
    return fallback;
  }
}

export default function TradingPage() {
  const router = useRouter();
  const [prices, setPrices] = useState<Prices>(FALLBACK_PRICES);
  const [cash, setCash] = useState(() =>
    typeof window === "undefined"
      ? DEFAULT_CASH
      : Number(localStorage.getItem(CASH_KEY) || DEFAULT_CASH)
  );
  const [positions, setPositions] = useState<Positions>(() =>
    typeof window === "undefined" ? {} : readJson<Positions>(POSITIONS_KEY, {})
  );
  const [trades, setTrades] = useState<Trade[]>(() =>
    typeof window === "undefined" ? [] : readJson<Trade[]>(TRADES_KEY, [])
  );
  const [asset, setAsset] = useState<Asset>("BTC");
  const [side, setSide] = useState<"Buy" | "Sell">("Buy");
  const [amount, setAmount] = useState("");
  const [notice, setNotice] = useState("");
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);

  useEffect(() => {
    async function loadPrices() {
      try {
        const response = await fetch("/api/crypto/prices", { cache: "no-store" });
        const data = await response.json();
        if (response.ok && data.ok && data.prices) {
          setPrices((current) => ({ ...current, ...data.prices }));
        }
      } catch {
        // The paper trading screen remains usable with its clearly labelled fallback prices.
      } finally {
        setUpdatedAt(new Date());
      }
    }

    void loadPrices();
  }, []);

  const portfolioValue = useMemo(
    () =>
      Object.entries(positions).reduce((total, [symbol, units]) => {
        const price = prices[symbol as Asset] || 0;
        return total + Number(units || 0) * price;
      }, 0),
    [positions, prices]
  );

  const phpAmount = Number(amount || 0);
  const units = phpAmount > 0 ? phpAmount / prices[asset] : 0;
  const selectedUnits = Number(positions[asset] || 0);

  function persist(nextCash: number, nextPositions: Positions, nextTrades: Trade[]) {
    setCash(nextCash);
    setPositions(nextPositions);
    setTrades(nextTrades);
    localStorage.setItem(CASH_KEY, String(nextCash));
    localStorage.setItem(POSITIONS_KEY, JSON.stringify(nextPositions));
    localStorage.setItem(TRADES_KEY, JSON.stringify(nextTrades));
  }

  function placeOrder() {
    setNotice("");
    if (!Number.isFinite(phpAmount) || phpAmount <= 0) {
      setNotice("Enter a valid PHP order amount.");
      return;
    }

    if (side === "Buy" && phpAmount > cash) {
      setNotice("Your paper cash is not enough for this order.");
      return;
    }

    if (side === "Sell" && units > selectedUnits) {
      setNotice(`You only hold ${selectedUnits.toFixed(6)} ${asset} in this paper portfolio.`);
      return;
    }

    const nextCash = side === "Buy" ? cash - phpAmount : cash + phpAmount;
    const nextPositions = {
      ...positions,
      [asset]: side === "Buy" ? selectedUnits + units : selectedUnits - units,
    };
    const trade: Trade = {
      id: `PM-TRADE-${Date.now()}`,
      side,
      asset,
      phpAmount,
      units,
      price: prices[asset],
      createdAt: new Date().toISOString(),
    };

    persist(nextCash, nextPositions, [trade, ...trades].slice(0, 20));
    setAmount("");
    setNotice(`${side} order filled in your paper-trading portfolio.`);
  }

  function resetPortfolio() {
    persist(DEFAULT_CASH, {}, []);
    setNotice("Paper-trading portfolio reset to ₱100,000.00.");
  }

  return (
    <main className="min-h-screen bg-[#071326] px-4 py-6 text-white sm:px-6">
      <div className="mx-auto max-w-5xl pb-10">
        <header className="mb-6 flex items-center justify-between gap-4">
          <button
            onClick={() => router.push("/manny-pay/dashboard")}
            className="grid h-11 w-11 place-items-center rounded-2xl border border-white/10 bg-white/5 text-xl hover:bg-white/10"
            aria-label="Back to Pay Money dashboard"
          >
            ←
          </button>
          <div className="text-right">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-cyan-200/70">Pay Money</p>
            <h1 className="text-xl font-bold">Trading Platform</h1>
          </div>
        </header>

        <section className="overflow-hidden rounded-[28px] border border-cyan-300/15 bg-[radial-gradient(circle_at_85%_5%,rgba(34,211,238,0.23),transparent_32%),linear-gradient(135deg,#10284c,#071326_65%)] p-6 shadow-2xl sm:p-8">
          <p className="text-sm text-cyan-100/70">Paper Trading Account</p>
          <div className="mt-3 flex flex-wrap items-end justify-between gap-5">
            <div>
              <p className="text-4xl font-black tracking-tight sm:text-5xl">{php(cash + portfolioValue)}</p>
              <p className="mt-2 text-sm text-white/55">Total equity · cash and open positions</p>
            </div>
            <div className="flex gap-3 text-sm">
              <div className="rounded-2xl border border-white/10 bg-black/15 px-4 py-3"><p className="text-white/50">Available cash</p><p className="mt-1 font-bold">{php(cash)}</p></div>
              <div className="rounded-2xl border border-white/10 bg-black/15 px-4 py-3"><p className="text-white/50">Positions</p><p className="mt-1 font-bold">{php(portfolioValue)}</p></div>
            </div>
          </div>
          <p className="mt-5 text-xs leading-5 text-cyan-100/60">Practice only — orders do not use or move your Pay Money balance.</p>
        </section>

        <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(290px,.65fr)]">
          <section className="rounded-[28px] border border-white/10 bg-[#0c1b31] p-5 shadow-xl sm:p-6">
            <div className="flex items-center justify-between gap-3"><div><h2 className="text-xl font-bold">Markets</h2><p className="mt-1 text-sm text-white/50">PHP market prices for paper orders</p></div><span className="rounded-full bg-emerald-400/10 px-3 py-1.5 text-xs font-semibold text-emerald-300">Demo mode</span></div>
            <div className="mt-5 space-y-2">
              {ASSETS.map((item) => {
                const active = asset === item.symbol;
                return <button key={item.symbol} onClick={() => setAsset(item.symbol)} className={`flex w-full items-center justify-between rounded-2xl border p-4 text-left transition ${active ? "border-cyan-300/50 bg-cyan-300/10" : "border-white/5 bg-white/[0.03] hover:border-white/20"}`}>
                  <span className="flex items-center gap-3"><span className={`grid h-10 w-10 place-items-center rounded-xl ${item.color} text-sm font-black text-white`}>{item.symbol.slice(0, 1)}</span><span><span className="block font-bold">{item.symbol}</span><span className="text-sm text-white/45">{item.name}</span></span></span>
                  <span className="text-right"><span className="block font-bold">{php(prices[item.symbol])}</span><span className="text-xs text-white/40">Holdings: {Number(positions[item.symbol] || 0).toFixed(6)}</span></span>
                </button>;
              })}
            </div>
            <p className="mt-4 text-xs text-white/35">{updatedAt ? `Prices checked ${updatedAt.toLocaleTimeString("en-PH", { hour: "2-digit", minute: "2-digit" })}` : "Loading prices…"}</p>
          </section>

          <aside className="rounded-[28px] border border-white/10 bg-[#0c1b31] p-5 shadow-xl sm:p-6">
            <h2 className="text-xl font-bold">Place order</h2>
            <p className="mt-1 text-sm text-white/50">{asset} · {php(prices[asset])} per unit</p>
            <div className="mt-5 grid grid-cols-2 gap-2 rounded-2xl bg-black/20 p-1.5">
              {(["Buy", "Sell"] as const).map((option) => <button key={option} onClick={() => setSide(option)} className={`rounded-xl py-3 text-sm font-bold ${side === option ? option === "Buy" ? "bg-emerald-400 text-[#062217]" : "bg-rose-400 text-[#2d0712]" : "text-white/55 hover:text-white"}`}>{option}</button>)}
            </div>
            <label className="mt-5 block text-sm font-medium text-white/70">Order value</label>
            <div className="mt-2 flex items-center rounded-2xl border border-white/10 bg-black/20 px-4 focus-within:border-cyan-300/60"><span className="text-lg text-white/45">₱</span><input value={amount} onChange={(event) => setAmount(event.target.value.replace(/[^0-9.]/g, ""))} inputMode="decimal" placeholder="0.00" className="w-full bg-transparent px-3 py-4 text-xl font-bold outline-none placeholder:text-white/20" /></div>
            <div className="mt-4 rounded-2xl bg-white/[0.04] p-4 text-sm"><div className="flex justify-between text-white/55"><span>Estimated units</span><span>{units.toFixed(6)} {asset}</span></div><div className="mt-3 flex justify-between text-white/55"><span>Available {asset}</span><span>{selectedUnits.toFixed(6)}</span></div></div>
            <button onClick={placeOrder} className={`mt-5 w-full rounded-2xl py-4 font-bold ${side === "Buy" ? "bg-emerald-400 text-[#062217]" : "bg-rose-400 text-[#2d0712]"}`}>{side} {asset} · Paper order</button>
            {notice && <p className="mt-4 rounded-xl border border-cyan-300/15 bg-cyan-300/10 p-3 text-sm text-cyan-100">{notice}</p>}
          </aside>
        </div>

        <section className="mt-6 rounded-[28px] border border-white/10 bg-[#0c1b31] p-5 shadow-xl sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-xl font-bold">Order history</h2><p className="mt-1 text-sm text-white/50">Stored separately from your Pay Money wallet activity.</p></div><button onClick={resetPortfolio} className="rounded-xl border border-white/15 px-4 py-2 text-sm font-semibold text-white/75 hover:bg-white/10">Reset demo</button></div>
          {trades.length === 0 ? <div className="mt-5 rounded-2xl border border-dashed border-white/10 py-10 text-center text-sm text-white/40">No paper orders yet. Select an asset and place your first practice trade.</div> : <div className="mt-5 space-y-2">{trades.map((trade) => <div key={trade.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white/[0.035] p-4"><div><p className={`font-bold ${trade.side === "Buy" ? "text-emerald-300" : "text-rose-300"}`}>{trade.side} {trade.asset}</p><p className="mt-1 text-xs text-white/45">{new Date(trade.createdAt).toLocaleString("en-PH")}</p></div><div className="text-right"><p className="font-bold">{php(trade.phpAmount)}</p><p className="mt-1 text-xs text-white/45">{trade.units.toFixed(6)} {trade.asset}</p></div></div>)}</div>}
        </section>
      </div>
    </main>
  );
}
