# Prime Diagnostic Centre - POS & Management System

A full-stack, responsive Point of Sale (POS) and Clinic Management System built for a diagnostic centre. This application handles patient registration, service billing, receipt generation, role-based access control, and provides an advanced analytics dashboard.

## 🚀 Features

- **Advanced POS Interface**: Streamlined checkout flow for receptionists to quickly add services, apply dynamic discounts (percentage or flat amount), and capture patient details.
- **Automated Receipt Printing**: Custom `@media print` layouts optimized for 80mm thermal printers, featuring reliable timing logic to prevent blank prints.
- **Role-Based Access Control (RBAC)**: Secure routing and UI elements restricted by user role (Admin vs Receptionist) using Supabase Auth.
- **Real-time Dashboard Analytics**: Advanced data visualization for admins, including revenue tracking, daily/weekly/monthly/custom date filtering, and service-specific breakdowns.
- **Service Management**: Easily add, edit, or categorize medical tests and services directly from the UI. Admins manage the catalogue and receptionists can add lab tests.
- **Transaction Safety**: Frontend rollback implementations to prevent ghost records if network connections drop during multi-table insertions.

## 🛠️ Tech Stack

- **Frontend**: React, Vite, React Router DOM
- **Styling**: Vanilla CSS with modern flexbox/grid layouts and CSS variables for theming
- **Icons**: Lucide React
- **Backend & Database**: Supabase (PostgreSQL)
- **Authentication**: Supabase Auth (Email/Password)
- **Deployment**: Vercel / Netlify (SPA optimized)

## 📦 Local Development Setup

1. **Clone the repository**
   ```bash
   git clone https://github.com/aliyan561/POS-app.git
   cd POS-app
   ```

2. **Install dependencies**
   ```bash
   npm install
   ```

3. **Environment Variables**
   Create a `.env` file in the root directory and add your Supabase keys:
   ```env
   VITE_SUPABASE_URL=your_supabase_url
   VITE_SUPABASE_ANON_KEY=your_supabase_anon_key
   ```

4. **Run the development server**
   ```bash
   npm run dev
   ```

## 🗄️ Database Schema Overview

This application relies on a relational PostgreSQL database with the following core tables:
- `patients`: Stores patient demographic information and contact details.
- `services`: Stores available medical tests, pricing, and hierarchical categories (parent/child relationship).
- `orders`: Links a patient to a transaction, storing total amounts, applied discounts, and timestamps.
- `order_items`: The line items for an order, linking `orders` to specific `services`.
- `user_roles`: Links a Supabase Auth UUID to a specific role (`admin` or `receptionist`).

## 🛡️ Security

- **Row Level Security (RLS)** is heavily utilized on the Supabase backend to ensure that database queries only succeed if the user is authenticated and authorized.
- Environment variables are strictly ignored from version control to prevent credential leakage.

## Balance payments

Run `supabase_balance_payments_migration.sql` once in the Supabase SQL Editor after
`supabase_payments_migration.sql`. It records the original booking payment and
later balance payments separately, so the daily closing uses the date money was
received. Until this migration is applied, the dashboard shows the existing
closing calculation and disables balance collection.

### Lab bookings

Run `supabase_lab_services_migration.sql` in the Supabase SQL Editor before deploying, even if the earlier per-test draft was installed. The migration keeps existing data. Old reporting deadlines are not sample collection times and are never copied into the new field. The insert policy uses existing Supabase table grants and row-level security.

1. Under Patient Booking, choose **Lab Services**. Admins and receptionists can save a reusable test with its name and price. Select a saved test to book it. Switching to **Normal Services** keeps the same patient and basket.
2. With a lab test in the basket, enter when the sample was received in Karachi or press **Now**. This is required once per visit and saved on the order. For each lab test, enter **Reporting Date & Time** in Karachi time. It must be at or after collection and is saved in `order_items.reporting_at`. Test discounts apply per unit before any extra basket discount.
3. **Dashboard → Lab Bookings** includes mixed visits. The order total includes all services. The timeframe applies to the booking date. Visit Details shows the collection time and each test’s reporting time. Use **Set time** or **Edit time**, then **Save time** before reprinting or exporting. Updates require permission to update the order item. Earlier visits without a reporting time show Pending.

### Visit history for repeat patients

After the lab services migration, run `supabase_visit_details_migration.sql` once in Supabase SQL Editor before deploying. It adds nullable visit details and the per-test reporting timestamp if missing. Reload open POS tabs. Checkout checks for visit storage before creating a patient.

A repeat booking links a new order to the existing MR. MR lookup uses the latest visit to prefill patient details. Film, Image, Report, visit description and reporting notes start fresh. Dashboard edits and reporting notes apply to the selected order only. The shared patient row stays unchanged, so mobile lookup still uses the registered number.

Older orders without visit details use the existing patient data. The migration cannot reconstruct details already overwritten before this change. Run `node --test tests/visits.test.js` to check visit isolation.
