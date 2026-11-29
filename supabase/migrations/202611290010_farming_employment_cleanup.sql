BEGIN;

LOCK TABLE public.organization_invitations,public.facility_assignments IN ACCESS EXCLUSIVE MODE;

-- Stop if a writer created or changed data after the cutover archive.
DO $$
BEGIN
  IF EXISTS(
    SELECT FROM public.organization_invitations i
    WHERE i.status='PENDING' OR NOT EXISTS(
      SELECT FROM farming_history.retired_records h WHERE h.source_id=i.id
        AND h.source_table IN ('organization_invitations','202611290009:organization_invitations')
        AND (h.snapshot-'status'-'responded_at')=(to_jsonb(i)-'status'-'responded_at')
    )
  ) OR EXISTS(
    SELECT FROM public.facility_assignments a
    WHERE a.ends_at IS NULL OR NOT EXISTS(
      SELECT FROM farming_history.retired_records h WHERE h.source_id=a.id
        AND h.source_table IN ('facility_assignments','202611290009:facility_assignments')
        AND (h.snapshot-'ends_at')=(to_jsonb(a)-'ends_at')
    )
  ) THEN
    RAISE EXCEPTION 'Verify and archive remaining invitation and facility assignment rows before cleanup'
      USING ERRCODE='23514';
  END IF;
END $$;

-- These routes were replaced by direct Node transactions. Shared production
-- scope, audit and compatibility writers remain in use during the transition.
DROP FUNCTION public.org_cancel_invite(uuid,uuid),
  public.org_invitations(uuid,text),
  public.org_invite_staff(uuid,uuid,text,text,text),
  public.org_respond_invite(uuid,uuid,boolean,text),
  public.org_staff(uuid,uuid),
  public.org_assignments(uuid,uuid),
  public.org_end_assignment(uuid,uuid,uuid),
  public.org_set_assignment(uuid,uuid,text,uuid[],uuid,text[],text,timestamptz,timestamptz,uuid),
  public.org_member_role(uuid,uuid,uuid,text),
  public.org_remove_staff(uuid,uuid,uuid),
  public.org_update_profile(uuid,uuid,text,text,text,text,text,text),
  public.org_create(uuid,text,text,text,text,text,text,text),
  public.org_workspace(uuid),
  public.register_production_profile(uuid,text,text,text,public.user_role,text,text,public.organization_type,text);
DROP FUNCTION public.org_finish_staff_membership(uuid,uuid,uuid,text),
  public.org_verified_email(uuid,text),
  public.org_has_active_member_email(uuid,text,timestamptz),
  public.org_validate_profile(text,text,text,text,text,text);
DROP FUNCTION public.org_clip_assignment(uuid,public.organization_work_assignments,timestamptz),
  public.org_lock_farming_organization(uuid),
  public.org_require_manager(uuid,uuid);
DROP VIEW public.organization_work_assignments;
DROP TABLE public.organization_invitations,public.facility_assignments;

NOTIFY pgrst,'reload schema';
COMMIT;
