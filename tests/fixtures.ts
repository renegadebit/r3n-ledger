/** Synthetic statement data only. Never put real financial records in tests. */
export const STARLING_HEADER = 'Date,Counter Party,Reference,Type,Amount (GBP),Balance (GBP),Spending Category,Notes,Tags'

export const STARLING_CSV = [
  STARLING_HEADER,
  '06/04/2025,Etsy Payments,ETSY PAYOUT 123,FASTER PAYMENT,125.50,1125.50,INCOME,,',
  '06/04/2025,Corner Cafe,CORNER CAFE,CONTACTLESS,-4.50,1121.00,EATING_OUT,,',
  '06/04/2025,Corner Cafe,CORNER CAFE,CONTACTLESS,-4.50,1116.50,EATING_OUT,,',
  '10/04/2025,Royal Mail,ROYAL MAIL,ONLINE PAYMENT,-7.85,1108.65,SHOPPING,,',
  '12/04/2025,Web Host Ltd,HOSTING APR,CARD SUBSCRIPTION,-12.00,1096.65,BILLS_AND_SERVICES,,',
  '15/04/2025,Savings Pot,TRANSFER,TRANSFER,-100.00,996.65,SAVING,,'
].join('\n')

/** A later export overlapping the first: same last three rows plus new ones, including a third coffee. */
export const STARLING_CSV_OVERLAP = [
  STARLING_HEADER,
  '10/04/2025,Royal Mail,ROYAL MAIL,ONLINE PAYMENT,-7.85,1108.65,SHOPPING,,',
  '12/04/2025,Web Host Ltd,HOSTING APR,CARD SUBSCRIPTION,-12.00,1096.65,BILLS_AND_SERVICES,,',
  '15/04/2025,Savings Pot,TRANSFER,TRANSFER,-100.00,996.65,SAVING,,',
  '06/04/2025,Corner Cafe,CORNER CAFE,CONTACTLESS,-4.50,1121.00,EATING_OUT,,',
  '06/04/2025,Corner Cafe,CORNER CAFE,CONTACTLESS,-4.50,1116.50,EATING_OUT,,',
  '06/04/2025,Corner Cafe,CORNER CAFE,CONTACTLESS,-4.50,1112.00,EATING_OUT,,',
  '20/04/2025,Paper Supplies Co,INV 77,ONLINE PAYMENT,-23.10,973.55,SHOPPING,,'
].join('\n')
