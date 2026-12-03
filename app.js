const VIEW_KEY = "astracost-view-v1";
const BUDGET_KEY = "astracost-monthly-budget-v1";
const PALETTE = ["#3b82f6", "#8b5cf6", "#10b981", "#f59e0b", "#f43f5e", "#06b6d4"];
const APP_TITLE = "AI-Powered AWS Cloud Cost Optimization and Resource Recommendation System";
const ASSISTANT_ANSWERS = {
  spend: "Start with the Cost Explorer to compare your largest accounts and services. Compute, storage, databases, and data transfer are common cost drivers. Review the selected period and focus on the highest contributors first.",
  ec2: "Review EC2 instances with consistently low CPU utilization and consider rightsizing them. For stable workloads, evaluate Savings Plans or Reserved Instances, and schedule non-production instances to stop outside working hours. Validate performance requirements first.",
  s3: "Review bucket growth and object access patterns. Lifecycle policies can transition infrequently accessed objects to lower-cost storage classes; also check old versions, incomplete multipart uploads, and retention requirements before removing anything.",
  anomalies: "Investigate an anomaly by checking the affected account, service, and time period. Compare the change with deployments, usage spikes, storage growth, and data transfer. Confirm the cause before deciding whether action is needed.",
  forecast: "Use the forecast as a planning estimate rather than a guaranteed bill. Compare it with recent spending and known workload changes, then revisit the estimate regularly as usage patterns evolve.",
};

const state = {
  config: null,
  range: loadRange(),
  dashboard: null,
  generatedAt: new Date(),
  monthlyBudget: loadMonthlyBudget(),
};

const elements = {
  statsGrid: document.getElementById("statsGrid"),
  trendChart: document.getElementById("trendChart"),
  serviceLegend: document.getElementById("serviceLegend"),
  serviceTable: document.getElementById("serviceTable"),
  accountCards: document.getElementById("accountCards"),
  insightList: document.getElementById("insightList"),
  s3Kpis: document.getElementById("s3Kpis"),
  s3BarList: document.getElementById("s3BarList"),
  adminAccounts: document.getElementById("adminAccounts"),
  rangeSelector: document.getElementById("rangeSelector"),
  dashboardView: document.getElementById("dashboardView"),
  adminView: document.getElementById("adminView"),
  lastUpdated: document.getElementById("lastUpdated"),
  forecastPill: document.getElementById("forecastPill"),
};

const statTemplate = document.getElementById("statCardTemplate");
const accountTemplate = document.getElementById("accountCardTemplate");
const adminTemplate = document.getElementById("adminAccountTemplate");

const bindingFields = {
  hubAccountNumber: ["hub", "accountNumber"],
  hubRoleArn: ["hub", "roleArn"],
  hubRegion: ["hub", "region"],
  billingCurrency: ["billingCurrency"],
  timezone: ["timezone"],
  forecastWindow: ["forecastWindow"],
};

init();

function init() {
  bindGlobalActions();
  bindConfigInputs();
  document.getElementById("budgetInput").value = state.monthlyBudget;
  elements.rangeSelector.querySelectorAll(".segmented").forEach((button) => {
    button.classList.toggle("active", button.dataset.range === state.range);
  });
  loadBootstrap();
}

function loadRange() {
  return localStorage.getItem(VIEW_KEY) || "month";
}

function loadMonthlyBudget() {
  const saved = Number(localStorage.getItem(BUDGET_KEY));
  return Number.isFinite(saved) && saved >= 1 && saved <= 1000000000 ? saved : 100000;
}

async function loadBootstrap() {
  const payload = await fetchJson(`/api/bootstrap?range=${state.range}`);
  state.config = payload.config;
  state.dashboard = payload.dashboard;
  state.generatedAt = new Date(payload.dashboard.generatedAt);
  syncAdminForm();
  render();
}

function bindGlobalActions() {
  document.querySelectorAll(".nav-item").forEach((button) => {
    button.addEventListener("click", () => setView(button.dataset.view));
  });

  elements.rangeSelector.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-range]");
    if (!button) {
      return;
    }

    state.range = button.dataset.range;
    localStorage.setItem(VIEW_KEY, state.range);
    elements.rangeSelector.querySelectorAll(".segmented").forEach((item) => {
      item.classList.toggle("active", item === button);
    });
    refreshDashboard();
  });

  document.getElementById("refreshData").addEventListener("click", () => {
    refreshDashboard();
  });

  document.getElementById("budgetForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = document.getElementById("budgetInput");
    const budget = Number(input.value);
    if (!input.reportValidity() || !Number.isFinite(budget) || budget < 1 || budget > 1000000000) return;
    state.monthlyBudget = budget;
    localStorage.setItem(BUDGET_KEY, String(budget));
    document.getElementById("budgetFeedback").textContent = "Monthly budget saved in this browser.";
    renderBudget();
  });
  document.getElementById("budgetInput").addEventListener("input", () => {
    document.getElementById("budgetFeedback").textContent = "";
  });
  document.getElementById("savingsSlider").addEventListener("input", renderBudget);

  document.getElementById("assistantSuggestions").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-question]");
    if (button) addChatExchange(button.textContent.trim().slice(1).trim(), button.dataset.question);
  });

  document.getElementById("chatForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = document.getElementById("chatInput");
    const question = input.value.trim();
    if (!question) return;
    const text = question.toLowerCase();
    let topic = null;
    if (/\b(s3|storage|bucket)\b/.test(text)) topic = "s3";
    else if (/\b(ec2|compute|instance)\b/.test(text)) topic = "ec2";
    else if (/anomal|spike|unusual/.test(text)) topic = "anomalies";
    else if (/forecast|predict|future/.test(text)) topic = "forecast";
    else if (/spend|cost driver|service/.test(text)) topic = "spend";
    addChatExchange(question, topic);
    input.value = "";
  });

  document.getElementById("saveQuickConfig").addEventListener("click", () => {
    persistConfig(true);
    setView("admin");
  });

  document.getElementById("saveAdminTop").addEventListener("click", () => persistConfig(true));
  document.getElementById("resetAccounts").addEventListener("click", () => {
    state.config = {
      hub: {
        accountNumber: "672184905311",
        roleArn: "arn:aws:iam::672184905311:role/CostHubReadOnly",
        region: "ap-south-1",
      },
      billingCurrency: "USD",
      timezone: "Asia/Kolkata",
      forecastWindow: "30 days",
      accounts: [
        {
          name: "Platform Engineering",
          accountNumber: "109384756201",
          roleArn: "arn:aws:iam::109384756201:role/CostLinkedReadOnly",
          environment: "Production",
        },
        {
          name: "Data Analytics",
          accountNumber: "208475910624",
          roleArn: "arn:aws:iam::208475910624:role/CostLinkedReadOnly",
          environment: "Staging",
        },
        {
          name: "Payments Core",
          accountNumber: "394857102638",
          roleArn: "arn:aws:iam::394857102638:role/CostLinkedReadOnly",
          environment: "Production",
        },
        {
          name: "Customer Experience",
          accountNumber: "506271984350",
          roleArn: "arn:aws:iam::506271984350:role/CostLinkedReadOnly",
          environment: "Development",
        },
      ],
    };
    syncAdminForm();
    persistConfig(true);
  });

  elements.adminAccounts.addEventListener("input", (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || !state.config) {
      return;
    }

    const card = input.closest(".account-form-card");
    if (!card) {
      return;
    }

    const accountIndex = Number(card.dataset.accountIndex);
    if (Number.isNaN(accountIndex) || !state.config.accounts[accountIndex]) {
      return;
    }

    state.config.accounts[accountIndex][input.dataset.field] = input.value;
  });
}

function bindConfigInputs() {
  Object.keys(bindingFields).forEach((id) => {
    const element = document.getElementById(id);
    element.addEventListener("input", () => {
      if (!state.config) {
        return;
      }

      setNestedValue(state.config, bindingFields[id], element.value);
    });
  });
}

function syncAdminForm() {
  if (!state.config) {
    return;
  }

  Object.keys(bindingFields).forEach((id) => {
    const element = document.getElementById(id);
    element.value = getNestedValue(state.config, bindingFields[id]);
  });

  document.querySelectorAll(".account-form-card").forEach((card, index) => {
    const account = state.config.accounts[index];
    card.querySelectorAll("input").forEach((input) => {
      input.value = account[input.dataset.field];
    });
  });
}

async function persistConfig(refresh = false) {
  if (!state.config) {
    return;
  }

  const payload = await fetchJson("/api/config", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(state.config),
  });

  state.config = payload.config;
  syncAdminForm();
  if (refresh) {
    await refreshDashboard();
  }
}

async function refreshDashboard() {
  const dashboard = await fetchJson(`/api/dashboard?range=${state.range}`);
  state.dashboard = dashboard;
  state.generatedAt = new Date(dashboard.generatedAt);
  render();
}

function render() {
  if (!state.dashboard) {
    return;
  }

  renderStats(state.dashboard.stats);
  state.dashboard.services.forEach((service, index) => {
    service.color = PALETTE[index % PALETTE.length];
  });
  renderTrend(state.dashboard.trend);
  renderServiceMix(state.dashboard.services);
  renderAccounts(state.dashboard.accounts);
  renderServiceTable(state.dashboard.services);
  renderS3(state.dashboard.s3);
  renderInsights(state.dashboard.insights);
  renderAnalysisViews(state.dashboard);
  renderBudget();
  renderAdminAccounts();
  renderHeader(state.dashboard);
}

function renderStats(stats) {
  elements.statsGrid.innerHTML = "";
  stats.forEach((stat, index) => {
    const card = statTemplate.content.firstElementChild.cloneNode(true);
    card.dataset.tone = String(index % 4);
    card.querySelector(".eyebrow").textContent = stat.label;
    card.querySelector("h3").textContent = stat.title;
    card.querySelector(".stat-value").textContent = stat.value;
    card.querySelector(".stat-copy").textContent = stat.copy;
    card.querySelector(".stat-icon").textContent = stat.icon;
    elements.statsGrid.appendChild(card);
  });
}

function renderTrend(points) {
  const width = 760;
  const height = 280;
  const padding = 26;
  const strokeAreaWidth = width - padding * 2;
  const strokeAreaHeight = height - padding * 2;
  const min = Math.min(...points) * 0.92;
  const max = Math.max(...points) * 1.08;
  const xStep = strokeAreaWidth / (points.length - 1);

  const toX = (index) => padding + index * xStep;
  const toY = (value) => height - padding - ((value - min) / (max - min)) * strokeAreaHeight;

  const linePath = points
    .map((value, index) => `${index === 0 ? "M" : "L"}${toX(index).toFixed(1)},${toY(value).toFixed(1)}`)
    .join(" ");

  const areaPath = `${linePath} L ${toX(points.length - 1).toFixed(1)},${height - padding} L ${padding},${height - padding} Z`;

  const dots = points
    .map(
      (value, index) => `<circle cx="${toX(index).toFixed(1)}" cy="${toY(value).toFixed(1)}" r="4.5" />`
    )
    .join("");

  elements.trendChart.innerHTML = `
    <defs>
      <linearGradient id="trendFill" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="rgba(99,102,241,0.28)" />
        <stop offset="100%" stop-color="rgba(59,130,246,0.01)" />
      </linearGradient>
      <linearGradient id="trendStroke" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stop-color="#3b82f6" />
        <stop offset="100%" stop-color="#8b5cf6" />
      </linearGradient>
    </defs>
    <g stroke="#c7d2e5" stroke-dasharray="4 6">
      ${[0, 1, 2, 3, 4].map((index) => `<line x1="26" x2="734" y1="${50 + index * 48}" y2="${50 + index * 48}" />`).join("")}
    </g>
    <path d="${areaPath}" fill="url(#trendFill)" />
    <path d="${linePath}" fill="none" stroke="url(#trendStroke)" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" />
    <g fill="#ffffff" stroke="#6366f1" stroke-width="2.5">
      ${dots}
    </g>
  `;
}

function renderServiceMix(services) {
  const total = services.reduce((sum, item) => sum + item.value, 0);
  let start = 0;
  const segments = services.map((service) => {
    const end = start + (total ? (service.value / total) * 360 : 0);
    const segment = `${service.color} ${start.toFixed(2)}deg ${end.toFixed(2)}deg`;
    start = end;
    return segment;
  });
  document.getElementById("serviceDonut").style.background = `conic-gradient(${segments.join(", ")})`;
  document.getElementById("donutTotal").textContent = formatCurrency(total);

  elements.serviceLegend.innerHTML = services
    .map(
      (service) => `
        <div class="legend-item">
          <span class="legend-swatch" style="background:${service.color}"></span>
          <span class="legend-name">${service.name}</span>
          <strong>${formatCurrency(service.value)}</strong>
        </div>
      `
    )
    .join("");

  elements.forecastPill.textContent = `Forecast: ${formatCurrency(total * 1.06)}`;
}

function renderAccounts(accounts) {
  elements.accountCards.innerHTML = "";
  accounts.forEach((account) => {
    const card = accountTemplate.content.firstElementChild.cloneNode(true);
    card.querySelector("strong").textContent = account.name;
    card.querySelector("p").textContent = `${account.utilization}% average utilization`;
    const pill = card.querySelector(".status-pill");
    pill.textContent = account.status;
    pill.dataset.status = account.status.toLowerCase();

    const metrics = card.querySelector(".account-metrics");
    metrics.innerHTML = `
      <span class="metric-chip">Spend <b>${formatCurrency(account.cost)}</b></span>
      <span class="metric-chip">S3 <b>${formatCurrency(account.s3)}</b></span>
      <span class="metric-chip"><b>${account.services}</b> active services</span>
    `;
    const track = document.createElement("div");
    track.className = "utilization-track";
    const fill = document.createElement("div");
    fill.style.width = `${Math.min(100, Math.max(0, account.utilization))}%`;
    track.appendChild(fill);
    card.appendChild(track);
    elements.accountCards.appendChild(card);
  });
}

function renderServiceTable(services) {
  const total = services.reduce((sum, item) => sum + item.value, 0);
  elements.serviceTable.innerHTML = services
    .map((service) => {
      const share = ((service.value / total) * 100).toFixed(1);
      const deltaClass = service.delta > 0 ? "delta-up" : "delta-down";
      const deltaPrefix = service.delta > 0 ? "+" : "";
      return `
        <tr>
          <td><span class="table-dot" style="background:${service.color}"></span>${service.name}</td>
          <td>${formatCurrency(service.value)}</td>
          <td>${share}%</td>
          <td><span class="delta-pill ${deltaClass}">${deltaPrefix}${service.delta.toFixed(1)}%</span></td>
        </tr>
      `;
    })
    .join("");
}

function renderS3(s3) {
  elements.s3Kpis.innerHTML = `
    <div class="s3-kpi">
      <strong>${formatCurrency(s3.total)}</strong>
      <span>Total S3 spend</span>
    </div>
    <div class="s3-kpi">
      <strong>${s3.objects}</strong>
      <span>Stored objects</span>
    </div>
    <div class="s3-kpi">
      <strong>${s3.growth}</strong>
      <span>Quarter-over-quarter growth</span>
    </div>
    <div class="s3-kpi">
      <strong>${s3.lifecycle}</strong>
      <span>Lifecycle coverage</span>
    </div>
  `;

  elements.s3BarList.innerHTML = s3.buckets
    .map((bucket, index) => {
      const percent = Math.round(bucket.value * 100);
      return `
        <div class="bar-row">
          <div>
            <strong>${bucket.name}</strong>
            <small>Share of storage cost</small>
          </div>
          <div class="bar-track"><div class="bar-fill" style="width:${percent}%; background:${PALETTE[index % PALETTE.length]}"></div></div>
          <span>${percent}%</span>
        </div>
      `;
    })
    .join("");
}

function renderInsights(insights) {
  elements.insightList.innerHTML = insights
    .map(
      (insight, index) => `
        <article class="insight-card">
          <span class="insight-index">${index + 1}</span>
          <div>
            <strong>${insight.title}</strong>
            <p>${insight.body}</p>
          </div>
        </article>
      `
    )
    .join("");
}

function renderAdminAccounts() {
  if (!state.config) {
    return;
  }

  elements.adminAccounts.innerHTML = "";
  state.config.accounts.forEach((account, index) => {
    const card = adminTemplate.content.firstElementChild.cloneNode(true);
    card.dataset.accountIndex = String(index);
    card.querySelector(".eyebrow").textContent = `Account ${index + 1}`;
    card.querySelector("h3").textContent = account.name;
    card.querySelector(".chip").textContent = account.environment;

    card.querySelectorAll("input").forEach((input) => {
      const field = input.dataset.field;
      input.value = account[field];
    });

    elements.adminAccounts.appendChild(card);
  });
}

function renderHeader(profile) {
  const date = state.generatedAt.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  elements.lastUpdated.textContent = `${date} IST`;
  const hubSuffix = state.config.hub.accountNumber.slice(-4);
  document.title = `${APP_TITLE} | Hub ${hubSuffix} | ${profile.stats[0].value}`;
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, options);
  if (!response.ok) {
    throw new Error(`Request failed: ${response.status}`);
  }

  return response.json();
}

function setView(view) {
  document.querySelectorAll(".nav-item").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === view);
  });

  ["dashboard", "explorer", "optimization", "budget", "assistant", "admin"].forEach((name) => {
    const section = document.getElementById(`${name}View`);
    section.classList.toggle("hidden", name !== view);
    if (name === view) {
      section.classList.remove("view-enter");
      void section.offsetWidth;
      section.classList.add("view-enter");
    }
  });
  document.getElementById("overviewHero").classList.toggle("hidden", view !== "dashboard");
  elements.statsGrid.classList.toggle("hidden", view !== "dashboard");
  document.getElementById("overviewToolbar").classList.toggle("hidden", !["dashboard", "explorer", "optimization", "budget"].includes(view));
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function renderBudget() {
  if (!state.dashboard) return;
  const months = { month: 1, quarter: 3, year: 12 }[state.range] || 1;
  const labels = { month: "This month", quarter: "Quarter", year: "Year" };
  const spend = state.dashboard.accounts.reduce((total, account) => total + account.cost, 0);
  const budget = state.monthlyBudget * months;
  const used = spend / budget * 100;
  const remaining = budget - spend;
  const status = used >= 100 ? "over" : used >= 80 ? "watch" : "healthy";
  const ring = document.getElementById("budgetRing");
  ring.style.setProperty("--budget-progress", `${Math.min(used, 100)}%`);
  ring.dataset.status = status;
  ring.setAttribute("aria-valuenow", String(Math.min(100, Math.round(used))));
  ring.setAttribute("aria-valuetext", `${used.toFixed(1)}% of budget used`);
  document.getElementById("budgetPercent").textContent = `${used.toFixed(1)}%`;
  document.getElementById("budgetPeriod").textContent = labels[state.range] || "This month";
  document.getElementById("budgetSpend").textContent = formatCurrency(spend);
  document.getElementById("budgetTotal").textContent = formatCurrency(budget);
  document.getElementById("budgetBalanceLabel").textContent = remaining < 0 ? "Over budget by" : "Remaining";
  document.getElementById("budgetBalance").textContent = formatCurrency(Math.abs(remaining));
  const badge = document.getElementById("budgetStatus");
  badge.dataset.status = status;
  badge.textContent = status === "over" ? "Budget reached" : status === "watch" ? "Approaching limit" : "On track";
  const reduction = Number(document.getElementById("savingsSlider").value);
  const savings = spend * reduction / 100;
  document.getElementById("savingsPercent").textContent = `${reduction}%`;
  document.getElementById("scenarioSavings").textContent = formatCurrency(savings);
  document.getElementById("scenarioSpend").textContent = formatCurrency(spend - savings);
  document.getElementById("scenarioPercent").textContent = `${((spend - savings) / budget * 100).toFixed(1)}%`;
}

function addChatExchange(question, topic) {
  const messages = document.getElementById("chatMessages");
  const addMessage = (who, text) => {
    const message = document.createElement("div");
    message.className = `chat-message ${who === "You" ? "user-message" : "assistant-message"}`;
    const avatar = document.createElement("span");
    avatar.className = "chat-avatar";
    avatar.textContent = who === "You" ? "Y" : "✦";
    const body = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = who;
    const content = document.createElement("p");
    content.textContent = text;
    body.append(name, content);
    message.append(avatar, body);
    messages.appendChild(message);
  };
  addMessage("You", question);
  addMessage("AI Assistant", ASSISTANT_ANSWERS[topic] || "I can help with cloud spending, EC2, S3, anomalies, and forecasts. Please choose a suggested question or ask about one of these topics.");
  messages.scrollTop = messages.scrollHeight;
}

function renderAnalysisViews(dashboard) {
  const renderBreakdown = (id, items, total) => {
    const container = document.getElementById(id);
    container.replaceChildren();
    items.forEach((item) => {
      const row = document.createElement("div");
      row.className = "analysis-row";
      const header = document.createElement("div");
      header.className = "analysis-row-header";
      const name = document.createElement("strong");
      name.textContent = item.name;
      const amount = document.createElement("span");
      amount.textContent = `${formatCurrency(item.value)} · ${total ? (item.value / total * 100).toFixed(1) : "0.0"}%`;
      header.append(name, amount);
      const track = document.createElement("div");
      track.className = "analysis-track";
      const fill = document.createElement("div");
      fill.className = "analysis-fill";
      fill.style.width = `${total ? Math.min(100, item.value / total * 100) : 0}%`;
      if (item.color) fill.style.background = item.color;
      track.appendChild(fill);
      row.append(header, track);
      container.appendChild(row);
    });
  };
  const accounts = dashboard.accounts.map((item) => ({ name: item.name, value: item.cost }));
  const services = dashboard.services;
  renderBreakdown("explorerAccounts", accounts, accounts.reduce((sum, item) => sum + item.value, 0));
  renderBreakdown("explorerServices", services, services.reduce((sum, item) => sum + item.value, 0));
  const recommendations = document.getElementById("optimizationRecommendations");
  recommendations.replaceChildren();
  dashboard.insights.forEach((insight, index) => {
    const card = document.createElement("article");
    card.className = "recommendation-card";
    const number = document.createElement("span");
    number.className = "recommendation-number";
    number.textContent = String(index + 1).padStart(2, "0");
    const body = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent = insight.title;
    const text = document.createElement("p");
    text.textContent = insight.body.replace("Estimated monthly savings:", "Estimated savings for selected period:");
    body.append(title, text);
    card.append(number, body);
    recommendations.appendChild(card);
  });
  document.getElementById("optimizationSavings").textContent = dashboard.stats[2].value;
}

function getNestedValue(object, path) {
  return path.reduce((current, key) => current?.[key], object);
}

function setNestedValue(object, path, value) {
  let current = object;
  path.slice(0, -1).forEach((key) => {
    current = current[key];
  });
  current[path[path.length - 1]] = value;
}

function formatCurrency(value) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(value);
}
