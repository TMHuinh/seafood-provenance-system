-- PostgreSQL cannot use a newly added enum value until its transaction commits.
ALTER TYPE public.organization_type ADD VALUE IF NOT EXISTS 'FARMING_UNIT';
