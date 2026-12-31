//+------------------------------------------------------------------+
//| market-guards.mqh - pre-send guards required by MQL5 Market      |
//| validation.                                                      |
//|                                                                  |
//| Companion doc: references/quick-ref-market-validation.md         |
//|                                                                  |
//| The validator runs the same .ex5 on several brokers/accounts and |
//| counts every error-severity journal line the tester produces.    |
//| A refused request (10019 no money, 10029 frozen, 10034 volume    |
//| limit, 10018 market closed, 10014 invalid volume, 10015 invalid  |
//| price) therefore is a submission defect even when the strategy   |
//| still works. These guards check the documented rule BEFORE the   |
//| request leaves the terminal, and return an ASCII reason instead  |
//| of an order the server will refuse.                              |
//|                                                                  |
//| Ground rules encoded here (see the reference for the evidence):  |
//|   * A pending order reserves NO margin while it rests. Price the |
//|     market order it becomes, at its trigger price.               |
//|   * SYMBOL_VOLUME_LIMIT is the aggregate per-direction cap        |
//|     (open position + pending orders) and is usually 0.00 on a    |
//|     dev broker - the validation account publishes a real value.  |
//|   * SYMBOL_TRADE_FREEZE_LEVEL is an ABSOLUTE distance in points  |
//|     to the activating quote (Ask for buys, Bid for sells).       |
//|   * A symbol with no published session schedule is treated as    |
//|     open (documented blind spot).                                |
//|   * Nothing here refuses to initialise or to trade because of    |
//|     the account type, currency, leverage, tester flag or symbol  |
//|     suffix; guards only skip one request at a time.              |
//|                                                                  |
//| Include from an EA:                                              |
//|     #include "../templates/market-guards.mqh"                    |
//| (path relative to the EA under MQL5/Experts/...).                 |
//|                                                                  |
//| Usage - one call at every send path:                             |
//|                                                                  |
//|     double volume = CalcLotsFromSL(...);                          |
//|     CGuardResult g = GuardOrder(_Symbol, ORDER_TYPE_BUY,          |
//|                                 volume, ask, sl, tp);            |
//|     if (!g.ok) {                                                 |
//|         LogOnce((ulong)InpMagic, g.reason);   // one line, once   |
//|         return;                              // skip, do not stop |
//|     }                                                            |
//|     if (g.reason != "")                                          |
//|         Print("size adjusted: ", g.reason);  // capped, still sends|
//|     trade.Buy(volume, _Symbol, ask, sl, tp);                     |
//|                                                                  |
//| For a request that must keep its ticket while deferred (a pending |
//| leg armed but refused), use CDeferredRequest instead of a bool.  |
//+------------------------------------------------------------------+
#ifndef __MARKET_GUARDS_MQH__
#define __MARKET_GUARDS_MQH__

//+------------------------------------------------------------------+
//| Guard verdict codes. OK = send the request.                      |
//+------------------------------------------------------------------+
enum ENUM_GUARD_CODE
  {
   GUARD_OK = 0,             // request may be sent
   GUARD_TRADE_DISABLED,     // terminal / account / EA trading disabled
   GUARD_SYMBOL_MODE,        // symbol mode or order mode forbids this type
   GUARD_SESSION,            // outside the published trading session
   GUARD_PENDING_LIMIT,      // ACCOUNT_LIMIT_ORDERS reached
   GUARD_VOLUME_VALUE,       // volume below min / above max / off step
   GUARD_VOLUME_LIMIT,       // per-direction aggregate cap (10034)
   GUARD_STOPS,              // SL/TP inside SYMBOL_TRADE_STOPS_LEVEL
   GUARD_FREEZE,             // too close to the activation quote (10029)
   GUARD_MONEY,              // not enough free margin (10019)
   GUARD_NO_CHANGE           // modify request would change nothing (10025)
  };

//+------------------------------------------------------------------+
//| One guard result: verdict + ASCII reason suitable for the journal.|
//+------------------------------------------------------------------+
struct CGuardResult
  {
   bool             ok;       // true = pass
   ENUM_GUARD_CODE  code;     // machine-readable reason
   string           reason;   // one ASCII line, no emoji / typographic marks
  };

//+------------------------------------------------------------------+
//| Deferred request: keeps the ticket of a request already sent but  |
//| not accepted, or of a pending leg that must be retried later.     |
//| "Keep the first ticket" - a retry must modify that ticket, not    |
//| place a second order.                                             |
//+------------------------------------------------------------------+
struct CDeferredRequest
  {
   ulong            ticket;    // 0 = nothing sent yet
   ENUM_ORDER_TYPE  type;      // requested order type
   double           volume;
   double           price;
   double           sl;
   double           tp;
   ENUM_GUARD_CODE  code;      // why it is deferred
   string           reason;    // last ASCII reason
   datetime         retryAt;   // 0 = retry on next evaluation
   int              attempts;  // number of deferred attempts
  };

//+------------------------------------------------------------------+
//| Verdict constructors.                                            |
//+------------------------------------------------------------------+
CGuardResult GuardOk()
  {
   CGuardResult r;
   r.ok = true;
   r.code = GUARD_OK;
   r.reason = "";
   return r;
  }

CGuardResult GuardFail(const ENUM_GUARD_CODE code, const string reason)
  {
   CGuardResult r;
   r.ok = false;
   r.code = code;
   r.reason = reason;
   return r;
  }

//+------------------------------------------------------------------+
//| GuardNormalizeVolume: quantize DOWN to the symbol step.           |
//| Down, never up: rounding up can cross the per-direction cap and   |
//| inflates risk.                                                    |
//+------------------------------------------------------------------+
double GuardNormalizeVolume(const string symbol, const double volume)
  {
   double step = SymbolInfoDouble(symbol, SYMBOL_VOLUME_STEP);
   if(step <= 0.0)
      step = 0.01;
   //--- floor, never round up: 0.3/0.01 is 29.999999999999996 in binary
   double normalized = MathFloor(volume / step + 1e-7) * step;
   return NormalizeDouble(normalized, 8);
  }

//+------------------------------------------------------------------+
//| GuardVolumeValue: 10014 INVALID_VOLUME pre-check.                 |
//| Adjusts `volume` in place to a sendable value; fails when the     |
//| requested size cannot be carried at all (below min, above max).   |
//+------------------------------------------------------------------+
CGuardResult GuardVolumeValue(const string symbol, double &volume)
  {
   double vmin = SymbolInfoDouble(symbol, SYMBOL_VOLUME_MIN);
   double vmax = SymbolInfoDouble(symbol, SYMBOL_VOLUME_MAX);
   double step = SymbolInfoDouble(symbol, SYMBOL_VOLUME_STEP);
   if(step <= 0.0)
      step = 0.01;

   if(volume <= 0.0)
      return GuardFail(GUARD_VOLUME_VALUE,
                       StringFormat("volume %.2f is not positive", volume));
   if(volume > vmax)
      return GuardFail(GUARD_VOLUME_VALUE,
                       StringFormat("volume %.2f above max %.2f for %s",
                                    volume, vmax, symbol));

   double quantized = GuardNormalizeVolume(symbol, volume);
   if(quantized < vmin)
      return GuardFail(GUARD_VOLUME_VALUE,
                       StringFormat("volume %.2f quantized to %.2f, below min %.2f",
                                    volume, quantized, vmin));

   volume = quantized;
   return GuardOk();
  }

//+------------------------------------------------------------------+
//| GuardIsBuySide: does this order type add volume to the buy side?  |
//| Buy stop/limit belong to the buy side even though they activate   |
//| later; a per-direction cap counts them immediately.               |
//+------------------------------------------------------------------+
bool GuardIsBuySide(const ENUM_ORDER_TYPE type)
  {
   return (type == ORDER_TYPE_BUY
           || type == ORDER_TYPE_BUY_LIMIT
           || type == ORDER_TYPE_BUY_STOP
           || type == ORDER_TYPE_BUY_STOP_LIMIT);
  }

//+------------------------------------------------------------------+
//| GuardMarketType: the market order a pending becomes at trigger.   |
//| OrderCalcMargin() prices a pending type as 0.00 (no margin is     |
//| reserved while it rests), so a margin guard must use this type    |
//| at the order's trigger price.                                     |
//+------------------------------------------------------------------+
ENUM_ORDER_TYPE GuardMarketType(const ENUM_ORDER_TYPE type)
  {
   if(GuardIsBuySide(type))
      return ORDER_TYPE_BUY;
   if(type == ORDER_TYPE_SELL || type == ORDER_TYPE_SELL_LIMIT
      || type == ORDER_TYPE_SELL_STOP || type == ORDER_TYPE_SELL_STOP_LIMIT)
      return ORDER_TYPE_SELL;
   return type;
  }

//+------------------------------------------------------------------+
//| GuardCommittedVolume: volume already committed on a direction.    |
//| Counts the open position (hedging-aware) plus every pending order |
//| on the same side - exactly what SYMBOL_VOLUME_LIMIT aggregates.   |
//+------------------------------------------------------------------+
double GuardCommittedVolume(const string symbol, const ENUM_ORDER_TYPE type)
  {
   bool wantBuy = GuardIsBuySide(type);
   double committed = 0.0;

   //--- open positions: netting has one per symbol, hedging may have many
   if(AccountInfoInteger(ACCOUNT_MARGIN_MODE) == ACCOUNT_MARGIN_MODE_RETAIL_HEDGING)
     {
      for(int i = 0; i < PositionsTotal(); i++)
        {
         ulong ticket = PositionGetTicket(i);
         if(ticket == 0)
            continue;
         if(PositionGetString(POSITION_SYMBOL) != symbol)
            continue;
         bool isBuy = ((ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE)
                       == POSITION_TYPE_BUY);
         if(isBuy == wantBuy)
            committed += PositionGetDouble(POSITION_VOLUME);
        }
     }
   else if(PositionSelect(symbol))
     {
      bool isBuy = ((ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE)
                    == POSITION_TYPE_BUY);
      if(isBuy == wantBuy)
         committed += PositionGetDouble(POSITION_VOLUME);
     }

   //--- pending orders on the same side
   for(int i = 0; i < OrdersTotal(); i++)
     {
      ulong ticket = OrderGetTicket(i);
      if(ticket == 0)
         continue;
      if(OrderGetString(ORDER_SYMBOL) != symbol)
         continue;
      ENUM_ORDER_TYPE pendingType = (ENUM_ORDER_TYPE)OrderGetInteger(ORDER_TYPE);
      if(GuardIsBuySide(pendingType) != wantBuy)
         continue;
      committed += OrderGetDouble(ORDER_VOLUME_CURRENT);
     }

   return committed;
  }

//+------------------------------------------------------------------+
//| GuardVolumeLimit: 10034 LIMIT_VOLUME pre-check.                   |
//| Ceiling = min(SYMBOL_VOLUME_MAX, SYMBOL_VOLUME_LIMIT - committed).|
//| Fails when the remaining headroom cannot carry the minimum lot.   |
//| A limit of 0.00 means "not published" (usual on a dev broker) and |
//| is treated as no limit - but the guard must exist anyway: the      |
//| validation account publishes one.                                 |
//+------------------------------------------------------------------+
CGuardResult GuardVolumeLimit(const string symbol, const ENUM_ORDER_TYPE type,
                              double &volume)
  {
   double limit = SymbolInfoDouble(symbol, SYMBOL_VOLUME_LIMIT);
   double vmax  = SymbolInfoDouble(symbol, SYMBOL_VOLUME_MAX);
   double vmin  = SymbolInfoDouble(symbol, SYMBOL_VOLUME_MIN);

   if(limit <= 0.0)
      return GuardOk();          // not published: no aggregate cap known

   double committed = GuardCommittedVolume(symbol, type);
   double headroom  = limit - committed;
   if(headroom < vmin)
      return GuardFail(GUARD_VOLUME_LIMIT,
                       StringFormat("side headroom %.2f < min %.2f (limit %.2f, "
                                    "committed %.2f)",
                                    headroom, vmin, limit, committed));

   double ceiling = MathMin(vmax, headroom);
   if(volume <= ceiling)
      return GuardOk();

   //--- capping is not a failure: send the reduced size, but say so
   double capped = GuardNormalizeVolume(symbol, ceiling);
   if(capped < vmin)
      return GuardFail(GUARD_VOLUME_LIMIT,
                       StringFormat("side headroom %.2f cannot carry min %.2f "
                                    "after step %.2f",
                                    ceiling, vmin,
                                    SymbolInfoDouble(symbol, SYMBOL_VOLUME_STEP)));
   double requested = volume;
   volume = capped;
   CGuardResult cappedResult = GuardOk();
   cappedResult.reason = StringFormat("volume %.2f capped to %.2f "
                                      "(limit %.2f, committed %.2f)",
                                      requested, capped, limit, committed);
   return cappedResult;
  }

//+------------------------------------------------------------------+
//| GuardStops: 10016 INVALID_STOPS pre-check.                        |
//| For a market order the distance is measured from the entry price  |
//| (Ask for buys, Bid for sells); for a pending order from its       |
//| activation price. A symbol with stops level 0 still needs a       |
//| sanity margin (the broker may answer "invalid stops" at 1 point). |
//+------------------------------------------------------------------+
CGuardResult GuardStops(const string symbol, const ENUM_ORDER_TYPE type,
                        const double entryPrice, const double sl, const double tp)
  {
   if(sl <= 0.0 && tp <= 0.0)
      return GuardOk();          // no protective levels requested

   int stopsPoints = (int)SymbolInfoInteger(symbol, SYMBOL_TRADE_STOPS_LEVEL);
   double point = SymbolInfoDouble(symbol, SYMBOL_POINT);
   if(point <= 0.0)
      point = 1e-10;
   double minDist = (stopsPoints > 0 ? stopsPoints : 1) * point;

   bool isBuy = GuardIsBuySide(type);
   //--- BUY: SL below entry, TP above; SELL: mirrored
   if(sl > 0.0)
     {
      double dist = isBuy ? (entryPrice - sl) : (sl - entryPrice);
      if(dist < minDist)
         return GuardFail(GUARD_STOPS,
                          StringFormat("SL distance %.1f pts < minimum %.1f pts "
                                       "(stops level %d; SL %.5f entry %.5f)",
                                       dist / point, minDist / point, stopsPoints,
                                       sl, entryPrice));
     }
   if(tp > 0.0)
     {
      double dist = isBuy ? (tp - entryPrice) : (entryPrice - tp);
      if(dist < minDist)
         return GuardFail(GUARD_STOPS,
                          StringFormat("TP distance %.1f pts < minimum %.1f pts "
                                       "(stops level %d; TP %.5f entry %.5f)",
                                       dist / point, minDist / point, stopsPoints,
                                       tp, entryPrice));
     }
   return GuardOk();
  }

//+------------------------------------------------------------------+
//| GuardFreeze: 10029 FROZEN pre-check for a pending order.          |
//| Freeze is an ABSOLUTE distance to the quote that activates the    |
//| order: Ask for buy stop/limit, Bid for sell stop/limit. A          |
//| request inside the zone is refused and journalled as an error.    |
//| Returns OK for market orders (freeze governs pending operations). |
//+------------------------------------------------------------------+
CGuardResult GuardFreeze(const string symbol, const ENUM_ORDER_TYPE type,
                         const double activationPrice)
  {
   if(type == ORDER_TYPE_BUY || type == ORDER_TYPE_SELL)
      return GuardOk();

   int freezePoints = (int)SymbolInfoInteger(symbol, SYMBOL_TRADE_FREEZE_LEVEL);
   if(freezePoints <= 0)
      return GuardOk();          // not published: nothing to pre-check

   MqlTick tick;
   if(!SymbolInfoTick(symbol, tick))
      return GuardOk();          // no quote yet: let the strategy decide

   double point = SymbolInfoDouble(symbol, SYMBOL_POINT);
   if(point <= 0.0)
      point = 1e-10;
   double freezeDist = freezePoints * point;

   bool isBuy = GuardIsBuySide(type);
   double quote = isBuy ? tick.ask : tick.bid;
   double distance = MathAbs(activationPrice - quote);
   if(distance < freezeDist)
      return GuardFail(GUARD_FREEZE,
                       StringFormat("price %.5f is %.1f pts from %s %.5f "
                                    "(freeze %d pts)",
                                    activationPrice, distance / point,
                                    isBuy ? "Ask" : "Bid", quote, freezePoints));
   return GuardOk();
  }

//+------------------------------------------------------------------+
//| GuardFreezeTicket: resolve symbol/type/price of an existing       |
//| pending order and run GuardFreeze on it. Use before modifying or  |
//| deleting that ticket. Returns OK when the ticket is not a pending. |
//+------------------------------------------------------------------+
CGuardResult GuardFreezeTicket(const ulong ticket)
  {
   if(ticket == 0 || !OrderSelect(ticket))
      return GuardOk();          // no pending with this ticket: nothing to freeze
   string symbol = OrderGetString(ORDER_SYMBOL);
   ENUM_ORDER_TYPE type = (ENUM_ORDER_TYPE)OrderGetInteger(ORDER_TYPE);
   double price = OrderGetDouble(ORDER_PRICE_OPEN);
   return GuardFreeze(symbol, type, price);
  }

//+------------------------------------------------------------------+
//| GuardSession: 10018 MARKET_CLOSED pre-check.                      |
//| Reads the published trade session for the current weekday and     |
//| time. A symbol with no published schedule is treated as open      |
//| (documented blind spot: a broker break that is not published      |
//| cannot be pre-empted).                                            |
//+------------------------------------------------------------------+
CGuardResult GuardSession(const string symbol, const datetime when = 0)
  {
   //--- Prefer server time: TimeCurrent() is the last known tick time and can
   //--- be stale across a weekend, which would misread the session cell.
   datetime at = when;
   if(at == 0)
     {
      at = TimeTradeServer();
      if(at <= 0)
         at = TimeCurrent();
     }
   MqlDateTime parts;
   TimeToStruct(at, parts);
   long secondOfDay = (long)parts.hour * 3600 + (long)parts.min * 60 + (long)parts.sec;
   ENUM_DAY_OF_WEEK day = (ENUM_DAY_OF_WEEK)parts.day_of_week;

   //--- The weekday loop runs over the whole week on purpose: a symbol
   //--- that publishes sessions Mon-Fri but none on Sunday must be seen
   //--- as CLOSED on Sunday, while a symbol that publishes no schedule
   //--- at all is treated as open (documented blind spot).
   bool anySchedule = false;
   bool openNow = false;
   for(int d = 0; d < 7; d++)
     {
      for(uint session = 0; session < 8; session++)
        {
         datetime from = 0, to = 0;
         if(!SymbolInfoSessionTrade(symbol, (ENUM_DAY_OF_WEEK)d, session, from, to))
            break;               // no more sessions for this day
         anySchedule = true;
         if(d != (int)day)
            continue;            // other weekday: only proves the schedule exists
         long startSec = (long)from;
         long endSec   = (long)to;
         if(endSec <= 0)
            endSec = 24 * 3600;  // "to 00:00" means end of day
         if(startSec <= endSec)
           {
            if(secondOfDay >= startSec && secondOfDay < endSec)
               openNow = true;
           }
         else                    // session crosses midnight
           {
            if(secondOfDay >= startSec || secondOfDay < endSec)
               openNow = true;
           }
        }
     }

   if(!anySchedule)
      return GuardOk();          // schedule not published: treat as open
   if(openNow)
      return GuardOk();
   return GuardFail(GUARD_SESSION,
                    StringFormat("%s: no trade session for weekday %d at %s",
                                 symbol, (int)day, TimeToString(at, TIME_MINUTES)));
  }

//+------------------------------------------------------------------+
//| GuardTradeAllowed: terminal / account / EA trading switches and   |
//| the symbol's trade mode + order mode for the requested type.      |
//| Never an INIT gate: a failure skips one request only.             |
//+------------------------------------------------------------------+
CGuardResult GuardTradeAllowed(const string symbol, const ENUM_ORDER_TYPE type)
  {
   if(!TerminalInfoInteger(TERMINAL_TRADE_ALLOWED))
      return GuardFail(GUARD_TRADE_DISABLED, "terminal trading is disabled");
   if(!MQLInfoInteger(MQL_TRADE_ALLOWED))
      return GuardFail(GUARD_TRADE_DISABLED, "EA trading is disabled (MQL_TRADE_ALLOWED)");
   if(!AccountInfoInteger(ACCOUNT_TRADE_ALLOWED))
      return GuardFail(GUARD_TRADE_DISABLED, "account trading is disabled");
   if(!AccountInfoInteger(ACCOUNT_TRADE_EXPERT))
      return GuardFail(GUARD_TRADE_DISABLED, "account forbids expert trading");

   ENUM_SYMBOL_TRADE_MODE mode =
      (ENUM_SYMBOL_TRADE_MODE)SymbolInfoInteger(symbol, SYMBOL_TRADE_MODE);
   bool isBuy = GuardIsBuySide(type);
   if(mode == SYMBOL_TRADE_MODE_DISABLED)
      return GuardFail(GUARD_SYMBOL_MODE, "symbol trading is disabled");
   if(mode == SYMBOL_TRADE_MODE_CLOSEONLY)
      return GuardFail(GUARD_SYMBOL_MODE, "symbol is close-only");
   if(mode == SYMBOL_TRADE_MODE_LONGONLY && !isBuy)
      return GuardFail(GUARD_SYMBOL_MODE, "symbol allows long positions only");
   if(mode == SYMBOL_TRADE_MODE_SHORTONLY && isBuy)
      return GuardFail(GUARD_SYMBOL_MODE, "symbol allows short positions only");

   //--- SYMBOL_ORDER_MODE is a bitmask: a pending type can be forbidden by
   //--- the broker even when market orders are allowed (10030)
   long orderModes = SymbolInfoInteger(symbol, SYMBOL_ORDER_MODE);
   long needed = 0;
   switch(type)
     {
      case ORDER_TYPE_BUY:
      case ORDER_TYPE_SELL:            needed = SYMBOL_ORDER_MARKET;     break;
      case ORDER_TYPE_BUY_LIMIT:
      case ORDER_TYPE_SELL_LIMIT:      needed = SYMBOL_ORDER_LIMIT;      break;
      case ORDER_TYPE_BUY_STOP:
      case ORDER_TYPE_SELL_STOP:       needed = SYMBOL_ORDER_STOP;       break;
      case ORDER_TYPE_BUY_STOP_LIMIT:
      case ORDER_TYPE_SELL_STOP_LIMIT: needed = SYMBOL_ORDER_STOP_LIMIT; break;
      default:                         needed = 0;                       break;
     }
   if(needed != 0 && (orderModes & needed) == 0)
      return GuardFail(GUARD_SYMBOL_MODE,
                       StringFormat("symbol order mode %d forbids %s",
                                    (int)orderModes, EnumToString(type)));
   return GuardOk();
  }

//+------------------------------------------------------------------+
//| GuardPendingLimit: ACCOUNT_LIMIT_ORDERS pre-check.                |
//| A limit of 0 means "no limitation", not "zero orders allowed".    |
//+------------------------------------------------------------------+
CGuardResult GuardPendingLimit()
  {
   int maxOrders = (int)AccountInfoInteger(ACCOUNT_LIMIT_ORDERS);
   if(maxOrders <= 0)
      return GuardOk();
   int placed = OrdersTotal();
   if(placed >= maxOrders)
      return GuardFail(GUARD_PENDING_LIMIT,
                       StringFormat("pending orders %d >= account limit %d",
                                    placed, maxOrders));
   return GuardOk();
  }

//+------------------------------------------------------------------+
//| GuardNoChange: a modify request that changes nothing is answered   |
//| with 10025 and journalled as an error (validators count it).      |
//| Compares with a 1-point tolerance.                                |
//+------------------------------------------------------------------+
CGuardResult GuardNoChange(const string symbol,
                           const double oldPrice, const double newPrice,
                           const double oldSL, const double newSL,
                           const double oldTP, const double newTP)
  {
   double point = SymbolInfoDouble(symbol, SYMBOL_POINT);
   if(point <= 0.0)
      point = 1e-10;
   bool same = (MathAbs(oldPrice - newPrice) <= point
                && MathAbs(oldSL - newSL) <= point
                && MathAbs(oldTP - newTP) <= point);
   if(same)
      return GuardFail(GUARD_NO_CHANGE, "modify request changes nothing (10025)");
   return GuardOk();
  }

//+------------------------------------------------------------------+
//| GuardMoney: 10019 NO_MONEY pre-check.                             |
//| Prices the order type that will EXECUTE: a pending is charged as   |
//| the market order it becomes at the trigger price. Uses             |
//| ACCOUNT_MARGIN_FREE - the margin the account can still carry.      |
//+------------------------------------------------------------------+
CGuardResult GuardMoney(const string symbol, const ENUM_ORDER_TYPE type,
                        const double volume, const double triggerPrice)
  {
   ENUM_ORDER_TYPE execType = GuardMarketType(type);
   double margin = 0.0;
   if(!OrderCalcMargin(execType, symbol, volume, triggerPrice, margin))
      return GuardFail(GUARD_MONEY,
                       StringFormat("OrderCalcMargin failed on %s %s %.2f "
                                    "(error %d)",
                                    symbol, EnumToString(execType), volume,
                                    GetLastError()));
   double freeMargin = AccountInfoDouble(ACCOUNT_MARGIN_FREE);
   if(margin > freeMargin)
      return GuardFail(GUARD_MONEY,
                       StringFormat("not enough money: need %.2f, free %.2f "
                                    "for %s %s %.2f at %.5f",
                                    margin, freeMargin, symbol,
                                    EnumToString(execType), volume, triggerPrice));
   return GuardOk();
  }

//+------------------------------------------------------------------+
//| GuardOrder: the full placement chain, cheapest checks first.       |
//| Fails on the first guard that trips; `volume` may be adjusted in   |
//| place (quantized down / capped to the per-direction headroom).     |
//|                                                                   |
//| Covers 10014 invalid volume, 10018 market closed, 10019 no money,  |
//| 10030 invalid fill/order type, 10033 pending limit, 10034 volume   |
//| limit and 10016 invalid stops. 10029 freeze applies to modify and  |
//| delete, not to placement: use GuardFreeze / GuardFreezeTicket      |
//| explicitly (see the note in the chain).                            |
//+------------------------------------------------------------------+
CGuardResult GuardOrder(const string symbol, const ENUM_ORDER_TYPE type,
                        double &volume, const double price,
                        const double sl, const double tp)
  {
   CGuardResult g = GuardTradeAllowed(symbol, type);
   if(!g.ok)
      return g;

   g = GuardSession(symbol);
   if(!g.ok)
      return g;

   if(type != ORDER_TYPE_BUY && type != ORDER_TYPE_SELL)
     {
      g = GuardPendingLimit();
      if(!g.ok)
         return g;
     }

   g = GuardVolumeValue(symbol, volume);
   if(!g.ok)
      return g;

   g = GuardVolumeLimit(symbol, type, volume);
   if(!g.ok)
      return g;

   g = GuardStops(symbol, type, price, sl, tp);
   if(!g.ok)
      return g;

   //--- Freeze is deliberately NOT part of the placement chain: the server
   //--- allows placing a pending inside SYMBOL_TRADE_FREEZE_LEVEL, it only
   //--- refuses to modify/cancel it there (10029). Call GuardFreeze before
   //--- a placement only when the strategy must be able to cancel that
   //--- pending (a straddle leg does); call GuardFreezeTicket before any
   //--- modify/delete.
   g = GuardMoney(symbol, type, volume, price);
   if(!g.ok)
      return g;

   return GuardOk();
  }

//+------------------------------------------------------------------+
//| DeferRequest: record a refusal, KEEPING a ticket that already     |
//| exists. A retry must modify that ticket, never place a new order. |
//| `backoffSeconds` 0 = retry at the next evaluation.                |
//+------------------------------------------------------------------+
void DeferRequest(CDeferredRequest &req, const CGuardResult &verdict,
                  const int backoffSeconds = 0)
  {
   req.code = verdict.code;
   req.reason = verdict.reason;
   req.attempts++;
   req.retryAt = (backoffSeconds > 0
                  ? TimeCurrent() + backoffSeconds
                  : 0);
  }

//+------------------------------------------------------------------+
//| DeferKeepTicket: attach the ticket of the order that was actually |
//| sent (accepted or not) so later retries modify it.                |
//+------------------------------------------------------------------+
void DeferKeepTicket(CDeferredRequest &req, const ulong ticket)
  {
   if(req.ticket == 0)
      req.ticket = ticket;
  }

//+------------------------------------------------------------------+
//| DeferClear: forget the request (filled, cancelled or abandoned).  |
//+------------------------------------------------------------------+
void DeferClear(CDeferredRequest &req)
  {
   req.ticket = 0;
   req.type = ORDER_TYPE_BUY;
   req.volume = 0.0;
   req.price = 0.0;
   req.sl = 0.0;
   req.tp = 0.0;
   req.code = GUARD_OK;
   req.reason = "";
   req.retryAt = 0;
   req.attempts = 0;
  }

//+------------------------------------------------------------------+
//| DeferDue: may the deferred request be retried now?                |
//+------------------------------------------------------------------+
bool DeferDue(const CDeferredRequest &req, const datetime now = 0)
  {
   if(req.retryAt == 0)
      return true;
   datetime at = (now == 0 ? TimeCurrent() : now);
   return at >= req.retryAt;
  }

//+------------------------------------------------------------------+
//| LogOnce: journal one ASCII line per distinct key.                 |
//|                                                                   |
//| The validator counts error-severity lines; a retry loop that logs  |
//| per tick produced 1.29 M lines on one span. Call this instead of   |
//| Print() inside a retry path, keyed by ticket (or magic + code).    |
//| The table holds the 256 most recent keys, then resets - a refusal |
//| that survives 256 further refusals is worth one more line.         |
//+------------------------------------------------------------------+
bool LogOnce(const ulong key, const string message)
  {
   static ulong seen[];
   static int   count = 0;
   if(count >= 256)
     {
      ArrayResize(seen, 0);
      count = 0;
     }
   for(int i = 0; i < count; i++)
     {
      if(seen[i] == key)
         return false;           // already journalled
     }
   ArrayResize(seen, count + 1);
   seen[count++] = key;
   Print(message);
   return true;
  }

//+------------------------------------------------------------------+
//| LogOnce (string key): same contract for a symbol/order/request    |
//| key that is not a ticket, e.g. "EURUSD|session" or "USDJPY|money".|
//+------------------------------------------------------------------+
bool LogOnce(const string key, const string message)
  {
   static string seen[];
   static int    count = 0;
   if(count >= 256)
     {
      ArrayResize(seen, 0);
      count = 0;
     }
   for(int i = 0; i < count; i++)
     {
      if(seen[i] == key)
         return false;           // already journalled
     }
   ArrayResize(seen, count + 1);
   seen[count++] = key;
   Print(message);
   return true;
  }

#endif // __MARKET_GUARDS_MQH__
