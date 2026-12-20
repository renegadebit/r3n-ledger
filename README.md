# R3N Ledger

Keep your business records organised and get your Self Assessment figures ready, without a subscription or an online account.

R3N Ledger is a Windows bookkeeping app for **UK sole traders using cash basis accounting**. Import your bank statements, sort business and personal transactions, and see your income, allowable expenses and profit in one place. Your records stay on your computer.

![R3N Ledger Overview showing profit and Self Assessment totals for an example business](docs/images/r3n-ledger.png)

![R3N Ledger Transactions screen with example data](docs/images/transactions.webp)

## Download and install

**[Download the latest Windows installer](https://github.com/renegadebit/r3n-ledger/releases/latest)**

1. Open the latest release and download the **R3N-Ledger-Setup-…exe** installer.
2. Run the installer and follow the steps to choose where to install the app.
3. Open **R3N Ledger** from your Start menu or desktop shortcut.

The download is for **64-bit Windows**. You don't need Node.js, Excel or any development tools to use it. macOS and Linux installers are not available.

The installer is not code-signed, so Windows may show a SmartScreen warning. If you downloaded it from this repository's release page and want to proceed, select **More info → Run anyway**.

To update from version 0.1.2 or earlier, back up your ledger in Settings, close the app, then run the newer installer once. Uninstalling the app keeps your ledger on your computer.

## App updates

From version 0.1.3, R3N Ledger checks GitHub for updates after startup and every six hours. When an update is available, choose **Download update**. You can keep working while it downloads, then choose **Restart and install** when you are ready. A safety backup is saved in your data folder before installation.

You can also check manually in **Settings → App updates**, or turn off automatic checks there. Updates are never installed just because you close the app. If you are offline, bookkeeping continues to work as usual.

## Your first statement

1. Go to **Bank Accounts** and add an account, such as “Business current account”.
2. Open **Imports**, choose **Import statement**, and select the account and your bank's CSV or Excel statement.
3. Check the preview before importing. Starling statements are recognised automatically; transactions already imported are marked as duplicates and skipped.
4. Open **Review Queue** to sort the transactions that need your attention.
5. Check **Overview** and **Reports** to see your figures for the selected tax year.

You can undo an import from the import history if you chose the wrong file. UK tax years run from **6 April to 5 April**; check the year shown at the top of the app when reviewing your records.

## Spend less time categorising

The **Review Queue** groups transactions by merchant, so you can deal with several payments at once. Choose whether they are business, personal, transfers or excluded. For business transactions, choose a category too.

Leave **Create rule for future imports** selected to remember your choice. Rules can categorise matching transactions automatically the next time you import. They leave manually reviewed transactions alone unless you explicitly choose to include them when applying rules.

Use **Transactions** to search your records or make individual changes. Double-click a transaction to see its original statement details and change history. Press **?** in the app for keyboard shortcuts.

## Ready-made categories

Start with built-in categories for sales and services, stock and materials, office and phone costs, premises and utilities, travel and vehicles, staff and subcontractors, professional fees and insurance, marketing, tools, workwear and training. Business categories are mapped to Self Assessment reporting headings.

Personal tax, personal pensions, loan repayments and fines have separate categories that stay out of business profit. Categories and their allowable percentages are editable in **Categories**; split shared costs to record only the business-use share. A category's name does not automatically make every payment in it allowable.

The expanded categories are added automatically when you open an existing ledger in version 0.1.2 or later. Your existing categories, mappings and transactions are preserved. The defaults are based on [HMRC's self-employed expenses guidance](https://www.gov.uk/expenses-if-youre-self-employed); they are built into the app and do not update from HMRC automatically.

## Handle the details

- **Shared costs:** split a transaction between categories or businesses, or enter a business-use percentage for a bill that is partly personal.
- **Refunds:** link a refund to the original payment so it reduces the right expense or income category.
- **Cash and corrections:** use Adjustments for business money that doesn't appear on a bank statement.
- **Payment processor fees:** if you record net payouts from a service such as Etsy, PayPal or Stripe as sales, **Gross up processor fees** adds the fees to both sales and expenses. Don't enter those same gross sales again as a separate adjustment.
- **More than one business:** assign transactions to businesses and filter the reports to see each one separately.

## See your figures and export your records

**Overview** shows income, allowable expenses and cash-basis profit, plus anything that still needs attention. Choose a tax year or a custom date range at the top of the app.

**Reports** includes profit and loss, Self Assessment lines, monthly totals, suppliers, income sources and a breakdown by business. Click a figure to see the records behind it.

From the Reports toolbar, export an **Excel workbook** or **CSV** files to keep with your records or share with your accountant. The workbook includes detailed ledger lines and formulas so you can trace the totals.

R3N Ledger helps you organise and total your records. **It does not provide tax advice or submit a tax return to HMRC.**

## Keep a backup

Go to **Settings → Back up now…** to save your complete ledger as a `.r3nbackup` file. Keep a secure copy somewhere other than this computer: it contains your financial records.

To recover your records, choose **Settings → Restore from backup…**. The app checks the backup and shows what it contains before replacing your ledger. It saves a safety copy of your current data first, then restarts.

The app also keeps the most recent seven daily safety copies on the same computer. These help with mistakes but won't protect you if the computer or disk is lost. Overview reminds you when you haven't made your own backup for 30 days.

## Privacy and your data

There is no online account, cloud sync or automatic bank connection. You choose the statement files to import, and your ledger is stored locally. You choose whether to copy backups or exports elsewhere.

Update checks and downloads connect to GitHub and its download servers. They do not upload your ledger, bank statements or transactions. You can disable automatic checks in Settings.

On Windows, your data normally lives in `%APPDATA%\R3N Ledger`. **Settings** shows the exact location and lets you open the data and log folders. Removing the app does not remove these records.

## Help and feedback

**[Report a problem or suggest an improvement](https://github.com/renegadebit/r3n-ledger/issues)**. Include your app version, what you were trying to do and any error message. Please leave bank statements, account details and other private financial records out of issues and screenshots.

For working on the app itself, see [Development and release instructions](DEVELOPMENT.md), [Architecture](ARCHITECTURE.md) and the [Roadmap](ROADMAP.md).

## Licence

R3N Ledger is free software under the [GNU General Public License, version 3 or later](LICENSE). The bundled interface font, Geist, is under the SIL Open Font License.
