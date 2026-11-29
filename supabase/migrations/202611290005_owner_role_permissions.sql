BEGIN;

-- Confirmation is inherent to an active owner in their own organization.
-- Keep the original membership and audit rows for historical lookups.
CREATE OR REPLACE FUNCTION public.facility_permissions_at(p_actor uuid,p_farm uuid,p_at timestamptz) RETURNS text[]
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT coalesce((
  SELECT CASE m.role
    WHEN 'OWNER' THEN ARRAY['READ','MANAGE','BATCH_CREATE','BATCH_EDIT','LOG_CREATE','LOG_EDIT','LOG_CONFIRM',
      'HARVEST_CREATE','HARVEST_EDIT','HARVEST_CONFIRM','TRANSPORT_CREATE']
    WHEN 'FACILITY_MANAGER' THEN ARRAY['READ','MANAGE','BATCH_CREATE','BATCH_EDIT','LOG_CREATE','LOG_EDIT'] || a.permissions
    ELSE ARRAY[]::text[] END
  FROM public.farms f
  JOIN public.organizations o ON o.id=f.organization_id AND o.status AND o.type IN ('HOUSEHOLD','ENTERPRISE')
  JOIN public.organization_memberships m ON m.organization_id=o.id AND m.user_id=p_actor
    AND tstzrange(m.starts_at,m.ends_at,'[)') @> p_at
  JOIN public.user_profiles u ON u.id=m.user_id AND u.status AND u.role='FARMER'
  LEFT JOIN public.facility_assignments a ON a.farm_id=f.id AND a.membership_id=m.id
    AND tstzrange(a.starts_at,a.ends_at,'[)') @> p_at
  WHERE f.id=p_farm AND (m.role='OWNER' OR a.id IS NOT NULL)
 ),'{}'::text[]);
$$;

DROP FUNCTION public.org_member_permissions(uuid,uuid,uuid,text[]);

NOTIFY pgrst,'reload schema';
COMMIT;
