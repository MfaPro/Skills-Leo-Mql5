//+------------------------------------------------------------------+
//| MarketSpecProbe.mq5 - Market spec / Market-validation guard      |
//| probe.                                                           |
//|                                                                  |
//| One Strategy Tester run prints, for every requested symbol, what |
//| a Market-validation guard needs: digits, point, contract size,   |
//| calc / trade / exec mode, filling / expiration / order masks,    |
//| volume min/max/step/limit, stops and freeze levels, spread, the  |
//| trade-session schedule per weekday, and OrderCalcMargin probes   |
//| for 6 order types. One ENV card (account / terminal / tester     |
//| flags) prints in OnInit(). No trading, no objects, no Alert, no  |
//| WebRequest, no DLL, no internet.                                 |
//|                                                                  |
//| Output: tester journal (pure ASCII) + MQL5/Files/MarketSpecProbe |
//| .csv, 33 ';' columns, truncated each run (in the tester the file |
//| lands in <instance>/Tester/Agent-*/MQL5/Files/).                 |
//|                                                                  |
//| Reading it: pending order types must report margin=0.00 (MT5     |
//| reserves no margin for pending orders). Session cell             |
//| "no schedule" = the broker published nothing for ANY weekday;    |
//| "closed" = a schedule exists but that day is shut; an end of     |
//| 00:00 is midnight, not a zero-length session. The ENV card is a  |
//| LOG, never a veto: do not refuse to run on demo / netting / low  |
//| leverage / tester - print it and continue.                       |
//+------------------------------------------------------------------+
#property copyright "mql5-skills"
#property version   "1.00"
#property description "Market spec / guard probe: per-symbol spec, trade sessions, OrderCalcMargin and ENV card"
#property description "Run once in the Strategy Tester; also writes MQL5/Files/MarketSpecProbe.csv"

input string InpSymbols        = "";     // Comma list; empty = Market Watch (see InpUseMarketWatch)
input bool   InpUseMarketWatch = true;   // Empty list: true = all Market Watch, false = _Symbol only
input bool   InpPrintMargin    = true;   // Also run OrderCalcMargin probes
input bool   InpWriteCsv       = true;   // Write MQL5/Files/MarketSpecProbe.csv
input int    InpMaxSymbols     = 0;      // 0 = no cap; otherwise probe only the first N

string m_symbols[];                      // resolved probe list
int    m_symbolCount = 0;
bool   m_done        = false;            // OnTick dump guard
int    m_csvHandle   = INVALID_HANDLE;
double m_margins[6];                     // BUY, SELL, BUY_STOP, SELL_STOP, BUY_LIMIT, SELL_LIMIT; <0 = failed

//--- flag-mask tables: SYMBOL_FILLING_MODE / EXPIRATION_MODE / ORDER_MODE are
//--- bitmasks, so EnumToString() is wrong for them; decode them instead.
int    g_fillBits[3]  = {SYMBOL_FILLING_FOK, SYMBOL_FILLING_IOC, SYMBOL_FILLING_BOC};
string g_fillNames[3] = {"FOK", "IOC", "BOC"};
int    g_expBits[4]   = {SYMBOL_EXPIRATION_GTC, SYMBOL_EXPIRATION_DAY,
                         SYMBOL_EXPIRATION_SPECIFIED, SYMBOL_EXPIRATION_SPECIFIED_DAY};
string g_expNames[4]  = {"GTC", "DAY", "SPECIFIED", "SPECIFIED_DAY"};
int    g_ordBits[7]   = {SYMBOL_ORDER_MARKET, SYMBOL_ORDER_LIMIT, SYMBOL_ORDER_STOP,
                         SYMBOL_ORDER_STOP_LIMIT, SYMBOL_ORDER_SL, SYMBOL_ORDER_TP,
                         SYMBOL_ORDER_CLOSEBY};
string g_ordNames[7]  = {"MARKET", "LIMIT", "STOP", "STOP_LIMIT", "SL", "TP", "CLOSEBY"};

//+------------------------------------------------------------------+
//| Formatting helpers (ASCII only).                                 |
//+------------------------------------------------------------------+
string BoolToStr(const bool value) {
    return(value ? "true" : "false");
}

// FILE_CSV quotes a field holding the delimiter, but a raw CR/LF would
// still split a row: flatten control characters.
string CsvSafe(const string value) {
    string out = value;
    StringReplace(out, "\r", " ");
    StringReplace(out, "\n", " ");
    StringReplace(out, "\t", " ");
    return(out);
}

void AddFlag(string &text, const string name) {
    if(StringLen(text) > 0)
        text += "|";
    text += name;
}

string DayName(const int day) {
    string names[7] = {"SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"};
    return(day >= 0 && day <= 6 ? names[day] : "???");
}

string DecodeMask(const int mask, int &bits[], string &names[], const int count) {
    string out = "";
    for(int i = 0; i < count; i++)
        if((mask & bits[i]) != 0)
            AddFlag(out, names[i]);
    return(StringLen(out) > 0 ? out : "none");
}

//+------------------------------------------------------------------+
//| Symbol list: explicit CSV list, or Market Watch, or just _Symbol.|
//| Duplicates and unusable names are dropped.                       |
//+------------------------------------------------------------------+
bool SymbolUsable(const string symbol) {
    return(SymbolInfoDouble(symbol, SYMBOL_POINT) > 0.0);
}

void AddSymbol(const string symbol) {
    if(StringLen(symbol) == 0)
        return;
    if(!SymbolUsable(symbol)) {
        PrintFormat("SKIP [%s]: symbol not available in this terminal", symbol);
        return;
    }
    for(int i = 0; i < m_symbolCount; i++)
        if(m_symbols[i] == symbol)
            return;
    ArrayResize(m_symbols, m_symbolCount + 1);
    m_symbols[m_symbolCount] = symbol;
    m_symbolCount++;
}

bool ResolveSymbols(void) {
    m_symbolCount = 0;
    ArrayResize(m_symbols, 0);
    if(StringLen(InpSymbols) == 0) {
        if(InpUseMarketWatch) {
            int total = SymbolsTotal(true);
            for(int i = 0; i < total; i++)
                AddSymbol(SymbolName(i, true));
        } else {
            AddSymbol(_Symbol);
        }
    } else {
        string parts[];
        int n = StringSplit(InpSymbols, (ushort)',', parts);
        for(int i = 0; i < n; i++) {
            string item = parts[i];
            StringTrimLeft(item);
            StringTrimRight(item);
            AddSymbol(item);
        }
    }
    if(InpMaxSymbols > 0 && m_symbolCount > InpMaxSymbols) {
        m_symbolCount = InpMaxSymbols;
        ArrayResize(m_symbols, m_symbolCount);
    }
    return(m_symbolCount > 0);
}

//+------------------------------------------------------------------+
//| DumpSessions: print + return the trade schedule per weekday.     |
//| If SymbolInfoSessionTrade publishes nothing for the whole week   |
//| the cell says "no schedule" (distinct from a closed weekday).    |
//+------------------------------------------------------------------+
string DumpSessions(const string symbol) {
    string cells[7];
    bool published = false;
    for(int d = 0; d <= 6; d++) {
        string cell = "";
        for(uint idx = 0; idx < 16; idx++) {
            datetime fromTime = 0, toTime = 0;
            if(!SymbolInfoSessionTrade(symbol, (ENUM_DAY_OF_WEEK)d, idx, fromTime, toTime))
                break;
            if(StringLen(cell) > 0)
                cell += ",";
            cell += TimeToString(fromTime, TIME_MINUTES) + "-" + TimeToString(toTime, TIME_MINUTES);
        }
        cells[d] = cell;
        if(StringLen(cell) > 0)
            published = true;
    }
    string line = "";
    for(int d = 0; d <= 6; d++) {
        string cell = cells[d];
        if(StringLen(cell) == 0)
            cell = published ? "closed" : "no schedule";
        if(d > 0)
            line += " ";
        line += DayName(d) + "=" + cell;
    }
    PrintFormat("[%s] SESSIONS %s", symbol, line);
    return(line);
}

//+------------------------------------------------------------------+
//| Margin probes. Volume is 0.01 or SYMBOL_VOLUME_MIN if larger,    |
//| step-aligned. Pending prices are deliberately 50 points beyond   |
//| the market so all six probes share two prices and the order type |
//| is the only variable: pending -> 0.00 margin.                    |
//+------------------------------------------------------------------+
double ProbeVolume(const string symbol) {
    double lots = 0.01;
    double volMin = SymbolInfoDouble(symbol, SYMBOL_VOLUME_MIN);
    if(volMin > lots)
        lots = volMin;
    double volStep = SymbolInfoDouble(symbol, SYMBOL_VOLUME_STEP);
    if(volStep > 0.0)
        lots = MathRound(lots / volStep) * volStep;
    return(NormalizeDouble(lots, 8));
}

bool MarginProbe(const ENUM_ORDER_TYPE type, const string symbol, const double price,
                 const double lots, double &margin) {
    margin = 0.0;
    bool ok = OrderCalcMargin(type, symbol, lots, price, margin);
    PrintFormat("[%s] MARGIN %s price=%s lots=%s ok=%s margin=%.2f",
                symbol, EnumToString(type), DoubleToString(price, 5),
                DoubleToString(lots, 3), BoolToStr(ok), margin);
    return(ok);
}

void DumpMarginProbes(const string symbol) {
    for(int i = 0; i < 6; i++)
        m_margins[i] = -1.0;
    if(!InpPrintMargin)
        return;
    double point = SymbolInfoDouble(symbol, SYMBOL_POINT);
    double ask = SymbolInfoDouble(symbol, SYMBOL_ASK);
    double bid = SymbolInfoDouble(symbol, SYMBOL_BID);
    double lots = ProbeVolume(symbol);
    double up = ask + 50.0 * point;
    double down = bid - 50.0 * point;
    double freeMargin = AccountInfoDouble(ACCOUNT_MARGIN_FREE);
    PrintFormat("[%s] MARGIN base lots=%s ask=%s bid=%s free=%.2f",
                symbol, DoubleToString(lots, 3), DoubleToString(ask, 5),
                DoubleToString(bid, 5), freeMargin);

    double m = 0.0;
    if(MarginProbe(ORDER_TYPE_BUY, symbol, ask, lots, m))         m_margins[0] = m;
    if(MarginProbe(ORDER_TYPE_SELL, symbol, bid, lots, m))        m_margins[1] = m;
    if(MarginProbe(ORDER_TYPE_BUY_STOP, symbol, up, lots, m))     m_margins[2] = m;
    if(MarginProbe(ORDER_TYPE_SELL_STOP, symbol, down, lots, m))  m_margins[3] = m;
    if(MarginProbe(ORDER_TYPE_BUY_LIMIT, symbol, up, lots, m))    m_margins[4] = m;
    if(MarginProbe(ORDER_TYPE_SELL_LIMIT, symbol, down, lots, m)) m_margins[5] = m;

    string fits = "unknown";
    if(m_margins[0] >= 0.0)
        fits = (m_margins[0] <= freeMargin) ? "fits" : "does not fit";
    PrintFormat("[%s] MARGIN check min_lot BUY needs %.2f of free %.2f -> %s",
                symbol, m_margins[0], freeMargin, fits);
}

string MarginCell(const int index) {
    return(m_margins[index] < 0.0 ? "n/a" : DoubleToString(m_margins[index], 2));
}

//+------------------------------------------------------------------+
//| One CSV row per symbol. Delimiter is ';', so commas inside a     |
//| symbol name are harmless; CsvSafe() flattens CR/LF/tab.          |
//+------------------------------------------------------------------+
void WriteCsvRow(const string symbol, const string sessions) {
    if(m_csvHandle == INVALID_HANDLE)
        return;
    int digits = (int)SymbolInfoInteger(symbol, SYMBOL_DIGITS);
    double point = SymbolInfoDouble(symbol, SYMBOL_POINT);
    double contract = SymbolInfoDouble(symbol, SYMBOL_TRADE_CONTRACT_SIZE);
    long calcMode = SymbolInfoInteger(symbol, SYMBOL_TRADE_CALC_MODE);
    long tradeMode = SymbolInfoInteger(symbol, SYMBOL_TRADE_MODE);
    long execMode = SymbolInfoInteger(symbol, SYMBOL_TRADE_EXEMODE);
    int fillMask = (int)SymbolInfoInteger(symbol, SYMBOL_FILLING_MODE);
    int expMask = (int)SymbolInfoInteger(symbol, SYMBOL_EXPIRATION_MODE);
    int ordMask = (int)SymbolInfoInteger(symbol, SYMBOL_ORDER_MODE);

    FileWrite(m_csvHandle,
              CsvSafe(symbol), IntegerToString(digits), DoubleToString(point, 8),
              DoubleToString(contract, 2), IntegerToString((int)calcMode),
              EnumToString((ENUM_SYMBOL_CALC_MODE)calcMode), IntegerToString((int)tradeMode),
              EnumToString((ENUM_SYMBOL_TRADE_MODE)tradeMode),
              DoubleToString(SymbolInfoDouble(symbol, SYMBOL_VOLUME_MIN), 3),
              DoubleToString(SymbolInfoDouble(symbol, SYMBOL_VOLUME_MAX), 3),
              DoubleToString(SymbolInfoDouble(symbol, SYMBOL_VOLUME_STEP), 3),
              DoubleToString(SymbolInfoDouble(symbol, SYMBOL_VOLUME_LIMIT), 3),
              IntegerToString((int)SymbolInfoInteger(symbol, SYMBOL_TRADE_STOPS_LEVEL)),
              IntegerToString((int)SymbolInfoInteger(symbol, SYMBOL_TRADE_FREEZE_LEVEL)),
              IntegerToString((int)SymbolInfoInteger(symbol, SYMBOL_SPREAD)),
              IntegerToString(fillMask), DecodeMask(fillMask, g_fillBits, g_fillNames, 3),
              IntegerToString(expMask), DecodeMask(expMask, g_expBits, g_expNames, 4),
              IntegerToString(ordMask), DecodeMask(ordMask, g_ordBits, g_ordNames, 7),
              IntegerToString((int)execMode),
              EnumToString((ENUM_SYMBOL_TRADE_EXECUTION)execMode),
              CsvSafe(SymbolInfoString(symbol, SYMBOL_CURRENCY_PROFIT)),
              CsvSafe(SymbolInfoString(symbol, SYMBOL_CURRENCY_MARGIN)), CsvSafe(sessions),
              DoubleToString(AccountInfoDouble(ACCOUNT_MARGIN_FREE), 2),
              MarginCell(0), MarginCell(1), MarginCell(2), MarginCell(3), MarginCell(4),
              MarginCell(5));
}

//+------------------------------------------------------------------+
//| ENV card: account / terminal / tester facts. Diagnostic context  |
//| only - an EA must never refuse to run because of any of these.   |
//+------------------------------------------------------------------+
void DumpEnvironment(void) {
    Print("=== ENV CARD: log these, never refuse on them ===");
    PrintFormat("ENV account login=%s server=%s currency=%s leverage=1:%d margin_mode=%s(%d) trade_mode=%s(%d)",
                IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN)),
                AccountInfoString(ACCOUNT_SERVER), AccountInfoString(ACCOUNT_CURRENCY),
                (int)AccountInfoInteger(ACCOUNT_LEVERAGE),
                EnumToString((ENUM_ACCOUNT_MARGIN_MODE)AccountInfoInteger(ACCOUNT_MARGIN_MODE)),
                (int)AccountInfoInteger(ACCOUNT_MARGIN_MODE),
                EnumToString((ENUM_ACCOUNT_TRADE_MODE)AccountInfoInteger(ACCOUNT_TRADE_MODE)),
                (int)AccountInfoInteger(ACCOUNT_TRADE_MODE));
    PrintFormat("ENV balance=%.2f equity=%.2f free_margin=%.2f limit_orders=%d",
                AccountInfoDouble(ACCOUNT_BALANCE), AccountInfoDouble(ACCOUNT_EQUITY),
                AccountInfoDouble(ACCOUNT_MARGIN_FREE),
                (int)AccountInfoInteger(ACCOUNT_LIMIT_ORDERS));
    PrintFormat("ENV allowed account_trade=%s account_expert=%s terminal_trade=%s mql_trade=%s",
                BoolToStr(AccountInfoInteger(ACCOUNT_TRADE_ALLOWED) != 0),
                BoolToStr(AccountInfoInteger(ACCOUNT_TRADE_EXPERT) != 0),
                BoolToStr(TerminalInfoInteger(TERMINAL_TRADE_ALLOWED) != 0),
                BoolToStr(MQLInfoInteger(MQL_TRADE_ALLOWED) != 0));
    PrintFormat("ENV tester=%s terminal_connected=%s build=%d company=%s",
                BoolToStr(MQLInfoInteger(MQL_TESTER) != 0),
                BoolToStr(TerminalInfoInteger(TERMINAL_CONNECTED) != 0),
                (int)TerminalInfoInteger(TERMINAL_BUILD),
                TerminalInfoString(TERMINAL_COMPANY));
    PrintFormat("ENV symbols=%s use_market_watch=%s print_margin=%s write_csv=%s max_symbols=%d",
                (StringLen(InpSymbols) > 0 ? "explicit list" : "market watch fallback"),
                BoolToStr(InpUseMarketWatch), BoolToStr(InpPrintMargin),
                BoolToStr(InpWriteCsv), InpMaxSymbols);
    Print("ENV csv=MQL5/Files/MarketSpecProbe.csv (tester: <instance>/Tester/Agent-*/MQL5/Files/)");
}

//+------------------------------------------------------------------+
//| One compact block per symbol: spec, volume, levels, trade modes, |
//| currencies, sessions, margin probes, then the CSV row.           |
//+------------------------------------------------------------------+
void DumpSymbolSpec(const string symbol) {
    if(!SymbolUsable(symbol)) {
        PrintFormat("[%s] SKIP: symbol not available in this terminal", symbol);
        return;
    }
    double point = SymbolInfoDouble(symbol, SYMBOL_POINT);
    double contract = SymbolInfoDouble(symbol, SYMBOL_TRADE_CONTRACT_SIZE);
    long calcMode = SymbolInfoInteger(symbol, SYMBOL_TRADE_CALC_MODE);
    long tradeMode = SymbolInfoInteger(symbol, SYMBOL_TRADE_MODE);
    long execMode = SymbolInfoInteger(symbol, SYMBOL_TRADE_EXEMODE);
    int fillMask = (int)SymbolInfoInteger(symbol, SYMBOL_FILLING_MODE);
    int expMask = (int)SymbolInfoInteger(symbol, SYMBOL_EXPIRATION_MODE);
    int ordMask = (int)SymbolInfoInteger(symbol, SYMBOL_ORDER_MODE);

    PrintFormat("[%s] SPEC digits=%d point=%s contract=%s calc=%s(%d) spread_points=%d profit=%s margin=%s",
                symbol, (int)SymbolInfoInteger(symbol, SYMBOL_DIGITS),
                DoubleToString(point, 8), DoubleToString(contract, 2),
                EnumToString((ENUM_SYMBOL_CALC_MODE)calcMode), (int)calcMode,
                (int)SymbolInfoInteger(symbol, SYMBOL_SPREAD),
                SymbolInfoString(symbol, SYMBOL_CURRENCY_PROFIT),
                SymbolInfoString(symbol, SYMBOL_CURRENCY_MARGIN));
    PrintFormat("[%s] VOLUME min=%.3f max=%.3f step=%.3f limit=%.3f levels stops=%d freeze=%d",
                symbol, SymbolInfoDouble(symbol, SYMBOL_VOLUME_MIN),
                SymbolInfoDouble(symbol, SYMBOL_VOLUME_MAX),
                SymbolInfoDouble(symbol, SYMBOL_VOLUME_STEP),
                SymbolInfoDouble(symbol, SYMBOL_VOLUME_LIMIT),
                (int)SymbolInfoInteger(symbol, SYMBOL_TRADE_STOPS_LEVEL),
                (int)SymbolInfoInteger(symbol, SYMBOL_TRADE_FREEZE_LEVEL));
    PrintFormat("[%s] TRADE mode=%s(%d) exec=%s(%d) fill=%d[%s] expiration=%d[%s] order=%d[%s]",
                symbol, EnumToString((ENUM_SYMBOL_TRADE_MODE)tradeMode), (int)tradeMode,
                EnumToString((ENUM_SYMBOL_TRADE_EXECUTION)execMode), (int)execMode,
                fillMask, DecodeMask(fillMask, g_fillBits, g_fillNames, 3),
                expMask, DecodeMask(expMask, g_expBits, g_expNames, 4),
                ordMask, DecodeMask(ordMask, g_ordBits, g_ordNames, 7));

    string sessions = DumpSessions(symbol);
    DumpMarginProbes(symbol);
    WriteCsvRow(symbol, sessions);
}

//+------------------------------------------------------------------+
//| CSV handle + header. FILE_WRITE truncates, so one file per run.  |
//| In the tester each agent instance has its own MQL5/Files.        |
//+------------------------------------------------------------------+
bool OpenCsv(void) {
    m_csvHandle = FileOpen("MarketSpecProbe.csv", FILE_WRITE | FILE_CSV | FILE_ANSI, ';');
    if(m_csvHandle == INVALID_HANDLE) {
        PrintFormat("CSV: FileOpen failed err=%d - journal only this run", GetLastError());
        return(false);
    }
    FileWrite(m_csvHandle,
              "symbol", "digits", "point", "contract_size",
              "calc_mode", "calc_mode_name", "trade_mode", "trade_mode_name",
              "vol_min", "vol_max", "vol_step", "vol_limit",
              "stops_level", "freeze_level", "spread_points",
              "fill_mask", "fill_flags", "expiration_mask", "expiration_flags",
              "order_mask", "order_flags", "exec_mode", "exec_mode_name",
              "currency_profit", "currency_margin", "sessions",
              "margin_free", "margin_buy", "margin_sell", "margin_buy_stop",
              "margin_sell_stop", "margin_buy_limit", "margin_sell_limit");
    Print("CSV: MQL5/Files/MarketSpecProbe.csv opened (33 columns, ';' delimiter)");
    return(true);
}

//+------------------------------------------------------------------+
int OnInit(void) {
    m_done = false;
    m_csvHandle = INVALID_HANDLE;
    DumpEnvironment();
    if(!ResolveSymbols())
        Print("ERROR: no symbol to probe - check InpSymbols / Market Watch");
    else
        PrintFormat("PROBE: %d symbol(s) queued; dump runs on the first tick", m_symbolCount);
    if(InpWriteCsv)
        OpenCsv();
    return(INIT_SUCCEEDED);
}

//+------------------------------------------------------------------+
void OnTick(void) {
    // Probe only: no trading logic. First tick dumps everything, every
    // later tick is a no-op.
    if(m_done)
        return;
    m_done = true;
    for(int i = 0; i < m_symbolCount; i++)
        DumpSymbolSpec(m_symbols[i]);
}

//+------------------------------------------------------------------+
void OnDeinit(const int reason) {
    if(m_csvHandle != INVALID_HANDLE) {
        FileClose(m_csvHandle);
        m_csvHandle = INVALID_HANDLE;
    }
    if(m_done)
        PrintFormat("=== MarketSpecProbe done: %d symbol(s) ===", m_symbolCount);
    else
        Print("NOTE: no tick before deinit - the dump runs on the first tick");
}
//+------------------------------------------------------------------+
