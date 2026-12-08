-- NULL retains the existing default access. An empty JSON array disables every staff page.
ALTER TABLE users ADD COLUMN staff_pages JSON NULL;
