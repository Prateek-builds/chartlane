// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
export const FIELDS = [
  { name: 'Order Date', type: 'date', role: 'dimension', geo: null },
  { name: 'Region', type: 'string', role: 'dimension', geo: null },
  { name: 'Category', type: 'string', role: 'dimension', geo: null },
  { name: 'Sub-Category', type: 'string', role: 'dimension', geo: null },
  { name: 'Segment', type: 'string', role: 'dimension', geo: null },
  { name: 'Customer Name', type: 'string', role: 'dimension', geo: null },
  { name: 'Sales', type: 'real', role: 'measure', geo: null },
  { name: 'Profit', type: 'real', role: 'measure', geo: null },
  { name: 'Quantity', type: 'integer', role: 'measure', geo: null },
  { name: 'Discount', type: 'real', role: 'measure', geo: null },
];

export const DATASOURCES = [
  { id: 'ds_retail', name: 'Retail', kind: 'extract', rows: 2000 },
];

const REGIONS = ['Central', 'East', 'South', 'West'];
const SEGMENTS = ['Consumer', 'Corporate', 'Home Office'];
const SUBCATEGORIES = {
  Furniture: ['Bookcases', 'Chairs', 'Furnishings', 'Tables'],
  'Office Supplies': ['Appliances', 'Art', 'Binders', 'Paper'],
  Technology: ['Accessories', 'Copiers', 'Machines', 'Phones'],
};
const CATEGORIES = Object.keys(SUBCATEGORIES);
const CATEGORY_SCALE = [1.2, 0.65, 1.55];
const DISCOUNTS = [0, 0, 0.1, 0.15, 0.2, 0.3, 0.4];
const CUSTOMERS = [
  'Aaron Bergman', 'Adam Bellavance', 'Adrian Barton', 'Alan Barnes',
  'Alex Russell', 'Alice McCarthy', 'Amanda Cohen', 'Amy Hunt',
  'Andrew Roberts', 'Ann Steele', 'Anna Johnson', 'Anthony Jacobs',
  'Barbara Fisher', 'Benjamin Foster', 'Beth Thompson', 'Brian Hughes',
  'Carlos Mendez', 'Caroline Wilson', 'Catherine Lee', 'Charles Nguyen',
  'Chris Miller', 'Christina Moore', 'Daniel Brown', 'David Smith',
  'Deborah Davis', 'Denise Taylor', 'Diana Clark', 'Edward Lewis',
  'Elizabeth Walker', 'Emily Hall', 'Eric Young', 'Frank Martinez',
  'Grace Kim', 'Hannah Wright', 'Henry Anderson', 'James King',
  'Jane Scott', 'Jason Green', 'Jennifer Adams', 'Jessica Baker',
];

function createRandom(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let value = seed;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

const random = createRandom(0x5449544e);
const money = value => Math.round(value * 100) / 100 || 0;
const pick = values => values[Math.floor(random() * values.length)];
const dateStart = Date.UTC(2022, 0, 1);
const dayMs = 86400000;

export const ROWS = Array.from({ length: 2000 }, () => {
  const orderDate = new Date(
    dateStart + Math.floor(random() * 1461) * dayMs,
  ).toISOString().slice(0, 10);
  const region = pick(REGIONS);
  const categoryIndex = Math.floor(random() * CATEGORIES.length);
  const category = CATEGORIES[categoryIndex];
  const subCategory = pick(SUBCATEGORIES[category]);
  const segment = pick(SEGMENTS);
  const customerName = pick(CUSTOMERS);
  const quantity = 1 + Math.floor(random() * 8);
  const discount = pick(DISCOUNTS);
  const sales = money(
    (18 + random() * 220)
      * CATEGORY_SCALE[categoryIndex]
      * quantity
      * (1 - discount),
  );
  const profit = money(
    sales * (random() * 0.65 - 0.2) - discount * quantity * 12,
  );

  return {
    'Order Date': orderDate,
    Region: region,
    Category: category,
    'Sub-Category': subCategory,
    Segment: segment,
    'Customer Name': customerName,
    Sales: sales,
    Profit: profit,
    Quantity: quantity,
    Discount: discount,
  };
});

export const FUNCTIONS = [
  { name: 'ABS', category: 'Number', syntax: 'ABS(number)', description: 'Returns the absolute value of a number.' },
  { name: 'CEILING', category: 'Number', syntax: 'CEILING(number)', description: 'Rounds a number up to the nearest integer.' },
  { name: 'FLOOR', category: 'Number', syntax: 'FLOOR(number)', description: 'Rounds a number down to the nearest integer.' },
  { name: 'ROUND', category: 'Number', syntax: 'ROUND(number, [decimals])', description: 'Rounds a number to the specified decimal places.' },
  { name: 'POWER', category: 'Number', syntax: 'POWER(base, exponent)', description: 'Raises a base number to the specified exponent.' },
  { name: 'SQRT', category: 'Number', syntax: 'SQRT(number)', description: 'Returns the square root of a non-negative number.' },
  { name: 'CONTAINS', category: 'String', syntax: 'CONTAINS(string, substring)', description: 'Returns whether a string contains the given substring.' },
  { name: 'LEFT', category: 'String', syntax: 'LEFT(string, count)', description: 'Returns the leftmost characters of a string.' },
  { name: 'RIGHT', category: 'String', syntax: 'RIGHT(string, count)', description: 'Returns the rightmost characters of a string.' },
  { name: 'MID', category: 'String', syntax: 'MID(string, start, [length])', description: 'Returns characters from the middle of a string.' },
  { name: 'LEN', category: 'String', syntax: 'LEN(string)', description: 'Returns the number of characters in a string.' },
  { name: 'TRIM', category: 'String', syntax: 'TRIM(string)', description: 'Removes leading and trailing whitespace.' },
  { name: 'UPPER', category: 'String', syntax: 'UPPER(string)', description: 'Converts a string to uppercase.' },
  { name: 'LOWER', category: 'String', syntax: 'LOWER(string)', description: 'Converts a string to lowercase.' },
  { name: 'DATEADD', category: 'Date', syntax: 'DATEADD(part, interval, date)', description: 'Adds an interval to a date and returns the result.' },
  { name: 'DATEDIFF', category: 'Date', syntax: 'DATEDIFF(part, startDate, endDate)', description: 'Returns the difference between two dates in date parts.' },
  { name: 'DATEPART', category: 'Date', syntax: 'DATEPART(part, date)', description: 'Returns a numeric part of a date.' },
  { name: 'DATETRUNC', category: 'Date', syntax: 'DATETRUNC(part, date)', description: 'Truncates a date to the start of the specified part.' },
  { name: 'YEAR', category: 'Date', syntax: 'YEAR(date)', description: 'Returns the four-digit year of a date.' },
  { name: 'MONTH', category: 'Date', syntax: 'MONTH(date)', description: 'Returns the month of a date as a number from 1 to 12.' },
  { name: 'DAY', category: 'Date', syntax: 'DAY(date)', description: 'Returns the day of the month as a number.' },
  { name: 'IF', category: 'Logical', syntax: 'IF condition THEN result ELSE result END', description: 'Returns a result based on a conditional expression.' },
  { name: 'IIF', category: 'Logical', syntax: 'IIF(condition, thenValue, elseValue)', description: 'Returns one of two values based on a condition.' },
  { name: 'CASE', category: 'Logical', syntax: 'CASE expression WHEN value THEN result ELSE result END', description: 'Selects a result by comparing an expression with values.' },
  { name: 'IFNULL', category: 'Logical', syntax: 'IFNULL(expression, replacement)', description: 'Replaces a null value with the supplied expression.' },
  { name: 'ISNULL', category: 'Logical', syntax: 'ISNULL(expression)', description: 'Returns whether an expression evaluates to null.' },
  { name: 'ZN', category: 'Logical', syntax: 'ZN(expression)', description: 'Returns zero when a numeric expression is null.' },
  { name: 'SUM', category: 'Aggregate', syntax: 'SUM(expression)', description: 'Returns the sum of a numeric expression.' },
  { name: 'AVG', category: 'Aggregate', syntax: 'AVG(expression)', description: 'Returns the arithmetic mean of a numeric expression.' },
  { name: 'MIN', category: 'Aggregate', syntax: 'MIN(expression)', description: 'Returns the smallest value in a group.' },
  { name: 'MAX', category: 'Aggregate', syntax: 'MAX(expression)', description: 'Returns the largest value in a group.' },
  { name: 'COUNT', category: 'Aggregate', syntax: 'COUNT(expression)', description: 'Counts non-null values in a group.' },
  { name: 'COUNTD', category: 'Aggregate', syntax: 'COUNTD(expression)', description: 'Counts distinct non-null values in a group.' },
  { name: 'RUNNING_SUM', category: 'Table Calculation', syntax: 'RUNNING_SUM(expression)', description: 'Returns the cumulative sum across the current partition.' },
  { name: 'RUNNING_AVG', category: 'Table Calculation', syntax: 'RUNNING_AVG(expression)', description: 'Returns the cumulative average across the current partition.' },
  { name: 'WINDOW_SUM', category: 'Table Calculation', syntax: 'WINDOW_SUM(expression, [start, end])', description: 'Sums values within a window of the current partition.' },
  { name: 'WINDOW_AVG', category: 'Table Calculation', syntax: 'WINDOW_AVG(expression, [start, end])', description: 'Averages values within a window of the current partition.' },
  { name: 'RANK', category: 'Table Calculation', syntax: 'RANK(expression, [direction])', description: 'Returns the competition rank of each value in a partition.' },
  { name: 'INDEX', category: 'Table Calculation', syntax: 'INDEX()', description: 'Returns the one-based position of the current row.' },
  { name: 'LOOKUP', category: 'Table Calculation', syntax: 'LOOKUP(expression, [offset])', description: 'Returns a value from a row at a relative offset.' },
];
