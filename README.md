# AI-Powered AWS Cloud Cost Optimization and Resource Recommendation System

A local Flask-backed AWS cost optimization dashboard with an admin panel and local sample data for four AWS accounts.

## What is included

- Dashboard for account-level, service-level, and S3 cost analysis
- Admin panel to configure a hub account and four linked accounts
- Local persistence through SQLite and browser state
- No real AWS account, credential, deployment, or AWS API usage

## Stack

- Python, Flask, Pandas, NumPy, scikit-learn, SQLite
- HTML, CSS, JavaScript for the UI

## Run locally

1. Install the Python requirements with `pip install -r requirements.txt`.
2. Run `python app.py`.
3. Open `http://127.0.0.1:5000`.

## Notes

- The hub account, role ARN, and account list are editable from the Admin tab.
- The generated local data is intentionally realistic so the UI feels close to a live AWS cost product.
- All data is local and synthetic.
