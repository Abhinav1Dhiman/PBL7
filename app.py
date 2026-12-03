from __future__ import annotations

import json
import math
import sqlite3
from datetime import datetime
from pathlib import Path

import numpy as np
import pandas as pd
from flask import Flask, jsonify, request, send_from_directory
from sklearn.ensemble import IsolationForest
from sklearn.linear_model import LinearRegression


BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
DB_PATH = DATA_DIR / "astracost.sqlite"

APP_TITLE = "AI-Powered AWS Cloud Cost Optimization and Resource Recommendation System"

DEFAULT_CONFIG = {
    "hub": {
        "accountNumber": "672184905311",
        "roleArn": "arn:aws:iam::672184905311:role/CostHubReadOnly",
        "region": "ap-south-1",
    },
    "billingCurrency": "USD",
    "timezone": "Asia/Kolkata",
    "forecastWindow": "30 days",
    "accounts": [
        {
            "name": "Platform Engineering",
            "accountNumber": "109384756201",
            "roleArn": "arn:aws:iam::109384756201:role/CostLinkedReadOnly",
            "environment": "Production",
        },
        {
            "name": "Data Analytics",
            "accountNumber": "208475910624",
            "roleArn": "arn:aws:iam::208475910624:role/CostLinkedReadOnly",
            "environment": "Staging",
        },
        {
            "name": "Payments Core",
            "accountNumber": "394857102638",
            "roleArn": "arn:aws:iam::394857102638:role/CostLinkedReadOnly",
            "environment": "Production",
        },
        {
            "name": "Customer Experience",
            "accountNumber": "506271984350",
            "roleArn": "arn:aws:iam::506271984350:role/CostLinkedReadOnly",
            "environment": "Development",
        },
    ],
}

SERVICE_BASES = {
    "EC2": 9800,
    "S3": 2900,
    "RDS": 2300,
    "Lambda": 1200,
    "CloudWatch": 860,
    "Data Transfer": 1550,
}

SERVICE_UTILIZATION = {
    "EC2": 58,
    "S3": 34,
    "RDS": 47,
    "Lambda": 51,
    "CloudWatch": 62,
    "Data Transfer": 0,
}

ACCOUNT_FACTORS = {
    "Platform Engineering": 1.18,
    "Data Analytics": 0.92,
    "Payments Core": 1.29,
    "Customer Experience": 0.74,
}

REGIONS = ["ap-south-1", "us-east-1", "eu-west-1"]
BUCKET_TEMPLATE = [
    ("logs-prod", 0.32, "#79d9ff"),
    ("analytics-lake", 0.27, "#8f8dff"),
    ("media-archive", 0.18, "#2ef0a6"),
    ("backups", 0.14, "#ffcf5c"),
    ("misc", 0.09, "#ff7a90"),
]

app = Flask(__name__, static_folder=str(BASE_DIR), static_url_path="")


def load_config() -> dict:
    DATA_DIR.mkdir(exist_ok=True)
    with sqlite3.connect(DB_PATH) as connection:
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS app_config (
                config_key TEXT PRIMARY KEY,
                config_value TEXT NOT NULL
            )
            """
        )
        row = connection.execute(
            "SELECT config_value FROM app_config WHERE config_key = ?",
            ("config",),
        ).fetchone()
        if row is None:
            connection.execute(
                "INSERT OR REPLACE INTO app_config (config_key, config_value) VALUES (?, ?)",
                ("config", json.dumps(DEFAULT_CONFIG)),
            )
            connection.commit()
            return json.loads(json.dumps(DEFAULT_CONFIG))

        return json.loads(row[0])


def save_config(config: dict) -> dict:
    with sqlite3.connect(DB_PATH) as connection:
        connection.execute(
            "INSERT OR REPLACE INTO app_config (config_key, config_value) VALUES (?, ?)",
            ("config", json.dumps(config)),
        )
        connection.commit()
    return config


def month_labels(periods: int = 12) -> list[str]:
    series = pd.date_range(end=pd.Timestamp.today().normalize().replace(day=1), periods=periods, freq="MS")
    return [item.strftime("%Y-%m") for item in series]


def build_cost_frame(config: dict) -> pd.DataFrame:
    rng = np.random.default_rng(20261009)
    rows = []
    months = month_labels(12)

    for month_index, month in enumerate(months):
        seasonal = 1 + 0.06 * math.sin((month_index / 12.0) * math.tau)
        growth = 1 + (month_index * 0.015)

        for account in config["accounts"]:
            account_factor = ACCOUNT_FACTORS.get(account["name"], 1.0)
            for service, base_cost in SERVICE_BASES.items():
                service_seasonal = 1 + 0.04 * math.cos((month_index / 12.0) * math.tau + len(service))
                noise = float(rng.normal(1.0, 0.045))
                cost = round(base_cost * growth * seasonal * service_seasonal * account_factor * noise, 2)
                utilization = SERVICE_UTILIZATION[service]
                utilization += rng.normal(0.0, 4.0)
                if account["environment"] == "Production":
                    utilization += 3.5
                elif account["environment"] == "Development":
                    utilization -= 7.0
                utilization = float(np.clip(utilization, 12, 96))

                rows.append(
                    {
                        "month": month,
                        "account_name": account["name"],
                        "account_number": account["accountNumber"],
                        "environment": account["environment"],
                        "service": service,
                        "cost": cost,
                        "utilization": utilization,
                        "region": REGIONS[(month_index + len(account["name"])) % len(REGIONS)],
                    }
                )

    return pd.DataFrame(rows)


def seed_cost_table(cost_frame: pd.DataFrame) -> None:
    with sqlite3.connect(DB_PATH) as connection:
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS cost_rows (
                month TEXT NOT NULL,
                account_name TEXT NOT NULL,
                account_number TEXT NOT NULL,
                environment TEXT NOT NULL,
                service TEXT NOT NULL,
                cost REAL NOT NULL,
                utilization REAL NOT NULL,
                region TEXT NOT NULL
            )
            """
        )
        current_count = connection.execute("SELECT COUNT(*) FROM cost_rows").fetchone()[0]
        if current_count == len(cost_frame):
            return

        connection.execute("DELETE FROM cost_rows")
        cost_frame.to_sql("cost_rows", connection, if_exists="append", index=False)
        connection.commit()


def parse_window(range_key: str) -> int:
    return {"month": 1, "quarter": 3, "year": 12}.get(range_key, 1)


def format_currency(value: float) -> str:
    return f"${value:,.0f}"


def build_trend(monthly_totals: pd.Series) -> list[float]:
    values = monthly_totals.tolist()
    if len(values) < 2:
        return [round(values[0], 2)] * 12 if values else [0.0] * 12

    x_values = np.arange(len(values)).reshape(-1, 1)
    model = LinearRegression().fit(x_values, values)
    projected = model.predict(np.arange(len(values) + 1).reshape(-1, 1))
    smoothed = pd.Series(projected).rolling(window=2, min_periods=1).mean().tolist()[-12:]
    return [round(float(item), 2) for item in smoothed]


def detect_anomalies(cost_frame: pd.DataFrame) -> int:
    features = cost_frame[["cost", "utilization"]].copy()
    if len(features) < 8:
        return 0

    model = IsolationForest(contamination=0.08, random_state=20261009)
    labels = model.fit_predict(features)
    return int((labels == -1).sum())


def build_savings_recommendations(cost_frame: pd.DataFrame, range_key: str) -> tuple[list[dict], float]:
    recommendations: list[dict] = []
    total_savings = 0.0
    range_months = parse_window(range_key)

    service_totals = cost_frame.groupby("service")[["cost", "utilization"]].mean().reset_index()
    account_totals = cost_frame.groupby(["account_name", "environment"])["cost"].sum().reset_index()

    ec2_row = service_totals[service_totals["service"] == "EC2"].iloc[0]
    if ec2_row["utilization"] < 62:
        savings = float(ec2_row["cost"] * range_months * 0.12)
        total_savings += savings
        recommendations.append(
            {
                "title": "Rightsize EC2 footprint",
                "body": "EC2 utilization is below the preferred threshold in a few linked accounts. A rightsizing review can reduce idle capacity without affecting production workloads.",
                "savings": savings,
            }
        )

    s3_row = service_totals[service_totals["service"] == "S3"].iloc[0]
    if s3_row["cost"] > 2500:
        savings = float(s3_row["cost"] * range_months * 0.08)
        total_savings += savings
        recommendations.append(
            {
                "title": "Apply S3 lifecycle tiering",
                "body": "Storage cost is growing faster than the rest of the stack. Moving older objects into lower-cost storage classes will improve the storage curve.",
                "savings": savings,
            }
        )

    cw_row = service_totals[service_totals["service"] == "CloudWatch"].iloc[0]
    if cw_row["cost"] > 800:
        savings = float(cw_row["cost"] * range_months * 0.06)
        total_savings += savings
        recommendations.append(
            {
                "title": "Tune CloudWatch retention",
                "body": "Observability spend is elevated by verbose log streams. Reducing retention in lower environments will produce near-term savings.",
                "savings": savings,
            }
        )

    top_account = account_totals.sort_values("cost", ascending=False).iloc[0]
    account_savings = float(top_account["cost"] * 0.04)
    total_savings += account_savings
    recommendations.append(
        {
            "title": f"Review {top_account['account_name']} spend growth",
            "body": f"{top_account['account_name']} currently drives the highest spend in the selected window. This account should be reviewed for storage, compute, and transfer concentration.",
            "savings": account_savings,
        }
    )

    recommendations.sort(key=lambda item: item["savings"], reverse=True)
    return recommendations[:3], total_savings


def build_dashboard(range_key: str, config: dict) -> dict:
    cost_frame = build_cost_frame(config)
    seed_cost_table(cost_frame)

    months_to_use = parse_window(range_key)
    selected_months = month_labels(months_to_use)
    selected_frame = cost_frame[cost_frame["month"].isin(selected_months)]
    if selected_frame.empty:
        selected_frame = cost_frame.tail(12)

    monthly_totals = cost_frame.groupby("month")["cost"].sum().sort_index()
    trend = build_trend(monthly_totals)

    service_totals = selected_frame.groupby("service")["cost"].sum().reset_index().sort_values("cost", ascending=False)
    current_month = cost_frame[cost_frame["month"] == cost_frame["month"].max()].groupby("service")["cost"].sum()

    services = []
    palette = ["#79d9ff", "#8f8dff", "#2ef0a6", "#ffcf5c", "#ff7a90", "#73f0d0"]
    for _, row in service_totals.iterrows():
        service_name = row["service"]
        current_value = float(row["cost"])
        prior_value = float(current_month.get(service_name, current_value / 1.08))
        delta = ((current_value - prior_value) / max(prior_value, 1)) * 100
        services.append(
            {
                "name": service_name,
                "value": round(current_value, 2),
                "delta": round(delta, 1),
                "color": palette[len(services) % len(palette)],
            }
        )

    account_totals = selected_frame.groupby(["account_name", "account_number", "environment"]).agg({"cost": "sum", "utilization": "mean"}).reset_index()
    accounts = []
    status_labels = ["Healthy", "Watch", "Spike", "Stable"]
    for index, row in account_totals.sort_values("cost", ascending=False).iterrows():
        accounts.append(
            {
                "name": row["account_name"],
                "cost": round(float(row["cost"]), 2),
                "s3": round(float(selected_frame[(selected_frame["account_name"] == row["account_name"]) & (selected_frame["service"] == "S3")]["cost"].sum()), 2),
                "services": int(selected_frame[selected_frame["account_name"] == row["account_name"]]["service"].nunique()),
                "status": status_labels[index % len(status_labels)],
                "utilization": round(float(row["utilization"]), 1),
            }
        )

    s3_frame = selected_frame[selected_frame["service"] == "S3"]
    s3_total = float(s3_frame["cost"].sum())
    s3_previous = float(cost_frame[cost_frame["month"].isin(month_labels(2)) & (cost_frame["service"] == "S3")]["cost"].sum())
    s3_growth = ((s3_total - s3_previous) / max(s3_previous, 1)) * 100
    s3_utilization = float(s3_frame["utilization"].mean()) if not s3_frame.empty else 0.0
    lifecycle_coverage = int(np.clip(100 - (s3_utilization * 0.65), 64, 88))
    stored_objects = int(max(s3_total * 98000, 250000000))

    anomalies = detect_anomalies(selected_frame)
    recommendations, savings = build_savings_recommendations(selected_frame, range_key)

    stats = [
        {
            "label": "Monthly spend" if range_key == "month" else "Selected spend",
            "title": "All accounts",
            "value": format_currency(float(selected_frame["cost"].sum())),
            "copy": f"{round(((selected_frame['cost'].sum() / max(cost_frame[cost_frame['month'].isin(selected_months)]['cost'].sum(), 1)) - 1) * 100, 1)}% vs baseline",
            "icon": "$",
        },
        {
            "label": "Forecast",
            "title": "Projected next period",
            "value": format_currency(float(np.mean(trend[-3:]) * 1.04 if trend else selected_frame["cost"].sum())),
            "copy": f"Based on {config['forecastWindow']} forecast window",
            "icon": "↗",
        },
        {
            "label": "Savings opportunity",
            "title": "Identified waste",
            "value": format_currency(savings),
            "copy": "Rightsizing, S3 lifecycle, and log retention",
            "icon": "◎",
        },
        {
            "label": "Anomalies",
            "title": "Flagged events",
            "value": str(anomalies),
            "copy": "Potential spending spikes and irregular cost curves",
            "icon": "!",
        },
    ]

    insights = [
        {
            "title": rec["title"],
            "body": f"{rec['body']} Estimated monthly savings: {format_currency(rec['savings'])}.",
        }
        for rec in recommendations
    ]

    return {
        "range": range_key,
        "generatedAt": datetime.now().isoformat(timespec="minutes"),
        "stats": stats,
        "trend": trend,
        "services": services,
        "accounts": accounts,
        "s3": {
            "total": round(s3_total, 2),
            "objects": f"{stored_objects/1_000_000_000:.1f}B" if stored_objects >= 1_000_000_000 else f"{stored_objects:,}",
            "growth": f"{s3_growth:+.1f}%",
            "lifecycle": f"{lifecycle_coverage}% covered",
            "buckets": [
                {"name": bucket_name, "value": value, "color": color}
                for bucket_name, value, color in BUCKET_TEMPLATE
            ],
        },
        "insights": insights[:3],
        "forecast": format_currency(float(np.mean(trend[-3:]) * 1.04 if trend else selected_frame["cost"].sum())),
    }


@app.route("/")
def home() -> str:
    return send_from_directory(BASE_DIR, "index.html")


@app.route("/api/bootstrap")
def bootstrap() -> tuple[dict, int]:
    config = load_config()
    range_key = request.args.get("range", "month")
    dashboard = build_dashboard(range_key, config)
    return jsonify({"title": APP_TITLE, "config": config, "dashboard": dashboard}), 200


@app.route("/api/dashboard")
def dashboard() -> tuple[dict, int]:
    config = load_config()
    range_key = request.args.get("range", "month")
    return jsonify(build_dashboard(range_key, config)), 200


@app.route("/api/config", methods=["GET", "POST"])
def config_endpoint() -> tuple[dict, int]:
    if request.method == "GET":
        return jsonify(load_config()), 200

    payload = request.get_json(force=True, silent=True) or {}
    merged = json.loads(json.dumps(DEFAULT_CONFIG))
    merged.update({key: value for key, value in payload.items() if key in {"billingCurrency", "timezone", "forecastWindow"}})
    merged["hub"].update(payload.get("hub", {}))

    accounts = payload.get("accounts", [])
    if isinstance(accounts, list) and len(accounts) == 4:
        merged["accounts"] = accounts

    saved = save_config(merged)
    return jsonify({"saved": True, "config": saved}), 200


if __name__ == "__main__":
    app.run(debug=True, host="127.0.0.1", port=5000)