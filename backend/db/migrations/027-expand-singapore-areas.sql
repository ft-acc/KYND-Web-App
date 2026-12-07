-- KYND-012: Expand Singapore service areas with real planning areas and postal codes.
-- Idempotent: updates placeholder pincodes and inserts missing areas for Singapore.

SET @sg_city_id := (SELECT id FROM cities WHERE cityName = 'Singapore' LIMIT 1);

-- Fix placeholder pincodes on existing Singapore areas if present
UPDATE city_areas
SET pincode = '819643'
WHERE city_id = @sg_city_id AND area_name = 'Singapore Changi Airport' AND (pincode IS NULL OR pincode = 'sector 45');

UPDATE city_areas
SET pincode = '018956'
WHERE city_id = @sg_city_id AND area_name = 'Marina Bay' AND (pincode IS NULL OR pincode = '333333');

-- Insert comprehensive Singapore areas if not already present
INSERT INTO city_areas (city_id, area_name, pincode, status)
SELECT @sg_city_id, seed.area_name, seed.pincode, 'active'
FROM (
  SELECT 'Ang Mo Kio' AS area_name, '560000' AS pincode UNION ALL
  SELECT 'Bedok', '460000' UNION ALL
  SELECT 'Bishan', '570000' UNION ALL
  SELECT 'Boon Lay', '640000' UNION ALL
  SELECT 'Bugis', '188021' UNION ALL
  SELECT 'Bukit Batok', '650000' UNION ALL
  SELECT 'Bukit Merah', '150000' UNION ALL
  SELECT 'Bukit Panjang', '670000' UNION ALL
  SELECT 'Bukit Timah', '588000' UNION ALL
  SELECT 'Chinatown', '058000' UNION ALL
  SELECT 'Choa Chu Kang', '680000' UNION ALL
  SELECT 'Clarke Quay', '179020' UNION ALL
  SELECT 'Clementi', '120000' UNION ALL
  SELECT 'East Coast', '449000' UNION ALL
  SELECT 'Geylang', '389000' UNION ALL
  SELECT 'HarbourFront', '098585' UNION ALL
  SELECT 'Holland Village', '277700' UNION ALL
  SELECT 'Hougang', '530000' UNION ALL
  SELECT 'Jurong East', '600000' UNION ALL
  SELECT 'Jurong West', '640000' UNION ALL
  SELECT 'Kallang', '339000' UNION ALL
  SELECT 'Katong / Joo Chiat', '427000' UNION ALL
  SELECT 'Marine Parade', '440000' UNION ALL
  SELECT 'Newton', '307987' UNION ALL
  SELECT 'Novena', '307506' UNION ALL
  SELECT 'Orchard', '238801' UNION ALL
  SELECT 'Pasir Ris', '510000' UNION ALL
  SELECT 'Paya Lebar', '409051' UNION ALL
  SELECT 'Punggol', '820000' UNION ALL
  SELECT 'Queenstown', '140000' UNION ALL
  SELECT 'Raffles Place / CBD', '048616' UNION ALL
  SELECT 'River Valley', '238000' UNION ALL
  SELECT 'Sembawang', '750000' UNION ALL
  SELECT 'Sengkang', '540000' UNION ALL
  SELECT 'Sentosa', '098269' UNION ALL
  SELECT 'Serangoon', '550000' UNION ALL
  SELECT 'Tampines', '520000' UNION ALL
  SELECT 'Tanjong Pagar', '078881' UNION ALL
  SELECT 'Tiong Bahru', '160000' UNION ALL
  SELECT 'Toa Payoh', '310000' UNION ALL
  SELECT 'Woodlands', '730000' UNION ALL
  SELECT 'Yishun', '760000'
) AS seed
WHERE @sg_city_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM city_areas ca
    WHERE ca.city_id = @sg_city_id AND LOWER(ca.area_name) = LOWER(seed.area_name)
  );
