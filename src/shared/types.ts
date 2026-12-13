export type BookingStatus =
  | 'confirmed'
  | 'pending'
  | 'lottery_pending'
  | 'cancelled'
  | 'checked_in'
  | 'completed'
  | 'rejected';

export type AdminRole = 'super_admin' | 'manager' | 'operator' | 'auditor';

export type QuotaScope = 'national_id_and_personnel' | 'national_id_only';

export interface AdminUserRecord {
  id: number;
  username: string;
  full_name: string;
  role: AdminRole;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  is_owner?: boolean;
  permissions?: string[];
}

export interface AdminSessionInfo {
  userId: number;
  username: string;
  fullName: string;
  role: AdminRole;
  isOwner?: boolean;
  permissions?: string[];
}

export type ExceptionType = 'extra_quota' | 'unblock' | 'whitelist_bypass';

export interface QuotaExceptionRecord {
  id: number;
  national_id: string;
  personnel_code: string;
  full_name: string;
  jalali_year: number;
  exception_type: ExceptionType;
  delta_quota: number;
  reason: string;
  granted_by: string;
  is_active: boolean;
  revoked_reason: string | null;
  revoked_by: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface RuleItem {
  num: string;
  title: string;
  desc: string;
}

export interface BookingFieldRules {
  full_name_required: boolean;
  personnel_code_required: boolean;
  province_required: boolean;
  department_required: boolean;
  companion_name_required: boolean;
  companion_national_id_required: boolean;
}

export interface SiteContent {
  organization_header_title: string;
  office_header_subtitle: string;
  header_logo_url: string;
  header_left_image_url: string;
  news_ticker_text: string;
  news_ticker_speed: number;
  villa_map_section_title: string;
  footer_credit_text: string;
  brand_title: string;
  nav_villa_label: string;
  nav_booking_label: string;
  nav_tracking_label: string;
  nav_rules_label: string;
  nav_admin_btn_label: string;

  hero_image_url: string;
  hero_title: string;
  hero_description: string;
  hero_cta_primary: string;
  hero_cta_secondary: string;
  hero_image_caption_title: string;
  hero_image_caption_subtitle: string;
  kpi_1_label: string;
  kpi_2_label: string;
  kpi_3_label: string;
  kpi_4_label: string;

  villa_section_kicker: string;
  villa_address_label: string;
  villa_distance_label: string;
  villa_capacity_label: string;
  villa_bedrooms_label: string;
  villa_area_label: string;
  villa_map_link_label: string;
  villa_amenities_title: string;
  booking_duration_template: string;
  hero_year_prefix: string;
  kpi_1_value_template: string;
  kpi_2_value_template: string;
  kpi_3_value_template: string;
  kpi_4_value_template: string;
  calendar_duration_label: string;
  calendar_year_label: string;
  calendar_loading_label: string;
  calendar_day_available_label: string;
  calendar_day_blackout_label: string;
  calendar_day_occupied_label: string;
  calendar_day_checkin_label: string;
  calendar_day_stay_label: string;
  calendar_day_checkout_label: string;
  calendar_legend_available: string;
  calendar_legend_stay: string;
  calendar_legend_checkout: string;
  calendar_legend_occupied: string;
  calendar_legend_blackout: string;
  calendar_selected_range_title: string;
  calendar_selected_checkin_prefix: string;
  calendar_selected_checkout_prefix: string;
  booking_national_id_label: string;
  booking_personnel_code_label: string;
  booking_mobile_label: string;
  booking_full_name_label: string;
  booking_province_label: string;
  booking_guest_count_label: string;
  booking_department_label: string;
  booking_companions_label: string;
  booking_notes_label: string;
  booking_verify_quota_label: string;
  booking_verifying_quota_label: string;
  booking_national_id_placeholder: string;
  booking_personnel_code_placeholder: string;
  booking_mobile_placeholder: string;
  booking_full_name_placeholder: string;
  booking_department_placeholder: string;
  booking_companions_placeholder: string;
  booking_notes_placeholder: string;
  receipt_copy_label: string;
  receipt_copied_label: string;
  receipt_print_label: string;
  receipt_tracking_code_label: string;
  receipt_villa_label: string;
  receipt_duration_label: string;
  receipt_checkin_label: string;
  receipt_checkout_label: string;
  receipt_person_label: string;
  receipt_personnel_province_label: string;
  receipt_address_label: string;
  receipt_close_label: string;

  booking_section_kicker: string;
  booking_section_title: string;
  booking_section_subtitle: string;
  booking_form_title: string;
  booking_form_subtitle: string;
  booking_submit_label: string;
  booking_maintenance_title: string;
  booking_maintenance_desc: string;
  receipt_title_confirmed: string;
  receipt_title_pending: string;
  receipt_subtitle: string;

  tracking_section_kicker: string;
  tracking_section_title: string;
  tracking_section_desc: string;
  tracking_submit_label: string;

  rules_section_kicker: string;
  rules_section_title: string;
  rules_items: RuleItem[];

  footer_heading_title: string;
  footer_legal_text: string;
  footer_support_prefix: string;
  footer_support_name: string;

  navbar_admin_mode_label: string;
  navbar_menu_aria_label: string;
  navbar_back_to_booking_label: string;
  navbar_header_image_placeholder: string;
  navbar_logo_alt: string;
  navbar_header_image_alt: string;
  villa_photo_exterior_alt_template: string;
  villa_photo_living_alt_template: string;
  villa_photo_bedroom_alt_template: string;
  villa_capacity_value_template: string;
  villa_bedrooms_value_template: string;
  villa_area_unit: string;
  booking_optional_label: string;
  booking_quota_policy_description: string;
  booking_national_id_invalid_hint: string;
  booking_time_prefix: string;
  booking_no_province_option_label: string;
  booking_max_guests_template: string;
  booking_guest_unit: string;
  booking_nights_unit: string;
  booking_calendar_today_label: string;
  booking_calendar_previous_month_aria: string;
  booking_calendar_next_month_aria: string;
  booking_submit_loading_label: string;
  booking_submit_select_date_hint: string;
  booking_error_select_date: string;
  booking_error_full_name: string;
  booking_error_national_id: string;
  booking_error_personnel_code: string;
  booking_error_mobile: string;
  booking_error_department: string;
  booking_error_generic: string;
  booking_error_quota_nid: string;
  booking_success_quota_template: string;
  booking_error_min_advance_template: string;
  booking_error_horizon_template: string;
  booking_error_blackout_reason_template: string;
  booking_error_blackout_generic: string;
  booking_error_overlap_template: string;
  tracking_national_id_label: string;
  tracking_national_id_placeholder: string;
  tracking_code_label: string;
  tracking_code_placeholder: string;
  tracking_mobile_label: string;
  tracking_mobile_placeholder: string;
  tracking_search_loading_label: string;
  tracking_mobile_verification_hint: string;
  tracking_cancel_deadline_template: string;
  tracking_quota_status_label: string;
  tracking_quota_used_label: string;
  tracking_quota_remaining_label: string;
  tracking_quota_summary_template: string;
  tracking_checkin_label: string;
  tracking_checkout_label: string;
  tracking_duration_guests_label: string;
  tracking_address_label: string;
  tracking_cancel_reason_template: string;
  tracking_self_cancel_reason: string;
  tracking_rejected_label: string;
  tracking_cancelled_label: string;
  tracking_cancel_confirm_label: string;
  tracking_cancel_loading_label: string;
  tracking_cancel_button_label: string;
  tracking_cancel_error: string;
  tracking_cancel_success_template: string;
  tracking_error_invalid_national_id: string;
  tracking_error_not_found: string;
  tracking_lottery_pending_message: string;
  tracking_lottery_winner_message: string;
  tracking_lottery_not_selected_message: string;
}

export interface StayPackageRecord {
  id: number;
  jalali_year: number;
  title: string;
  checkin_jalali: string;
  checkout_jalali: string;
  checkin_iso: string;
  checkout_iso: string;
  nights: number;
  status: 'open' | 'closed';
  applicant_count?: number;
  confirmed_count?: number;
  booking_count?: number;
  created_at?: string;
  updated_at?: string;
}

export interface Villa {
  id: number;
  slug: string;
  name: string;
  subtitle: string;
  address: string;
  distance_to_haram: string;
  location_url?: string;
  latitude?: number | null;
  longitude?: number | null;
  capacity: number;
  bedrooms: number;
  area_sqm: number;
  amenities: string[];
  image_url: string;
  gallery: string[];
  video_url: string;
  is_active: boolean;
  created_at: string;
}

export interface SystemSettings {
  organization_name: string;
  support_phone: string;
  default_nights: number;
  allow_custom_nights: boolean;
  min_nights: number;
  max_nights: number;
  max_bookings_per_year: number;
  quota_scope: QuotaScope;
  enforce_strict_mobile_uniqueness: boolean;
  enforce_whitelist: boolean;
  booking_horizon_days: number;
  min_advance_days: number;
  auto_approve: boolean;
  allow_same_day_turnover: boolean;
  allow_self_cancel: boolean;
  self_cancel_deadline_days: number;
  checkin_time: string;
  checkout_time: string;
  maintenance_mode: boolean;
  announcement_banner: string;
  site_content: SiteContent;
  booking_fields: BookingFieldRules;
}

export interface OccupiedRange {
  checkin_iso: string;
  checkout_iso: string;
  checkin_jalali: string;
  checkout_jalali: string;
  status: BookingStatus;
}

export interface BlackoutRange {
  id: number;
  villa_id: number | null;
  start_iso: string;
  end_iso: string;
  start_jalali: string;
  end_jalali: string;
  reason: string;
  created_at: string;
}

export interface BookingPublicReceipt {
  tracking_code: string;
  package_id?: number | null;
  villa_id: number;
  villa_name: string;
  villa_address: string;
  distance_to_haram: string;
  jalali_year: number;
  checkin_jalali: string;
  checkout_jalali: string;
  checkin_iso: string;
  checkout_iso: string;
  nights: number;
  full_name: string;
  national_id_masked: string;
  personnel_code: string;
  mobile_masked: string;
  province: string;
  department: string;
  guests_count: number;
  companion_names: string;
  companion_national_ids_masked: string;
  notes: string;
  status: BookingStatus;
  cancel_reason: string | null;
  checkin_time: string;
  checkout_time: string;
  created_at: string;
}

export interface AdminBookingRecord {
  id: number;
  tracking_code: string;
  villa_id: number;
  villa_name: string;
  jalali_year: number;
  checkin_jalali: string;
  checkout_jalali: string;
  checkin_iso: string;
  checkout_iso: string;
  nights: number;
  full_name: string;
  national_id: string;
  personnel_code: string;
  mobile: string;
  province: string;
  department: string;
  guests_count: number;
  companion_names: string;
  companion_national_ids: string;
  notes: string;
  status: BookingStatus;
  cancel_reason: string | null;
  client_ip: string;
  created_at: string;
  updated_at: string;
}

export interface EmployeeRecord {
  id: number;
  national_id: string;
  personnel_code: string;
  full_name: string;
  mobile: string;
  province: string;
  department: string;
  extra_quota: number;
  is_blocked: boolean;
  block_reason: string;
  created_at: string;
}

export interface BulkEmployeeRowInput {
  rowNumber: number;
  national_id: string;
  personnel_code: string;
  full_name: string;
  mobile: string;
  province: string;
  department: string;
  extra_quota: number;
  is_blocked: boolean;
  block_reason: string;
  clientValid: boolean;
  clientError?: string;
}

export interface BulkImportResult {
  total: number;
  inserted: number;
  updated: number;
  skipped: number;
  errors: Array<{ row: number; national_id: string; reason: string }>;
}

export interface AuditLogEntry {
  id: number;
  event_type: string;
  actor_type: 'colleague' | 'admin' | 'system';
  actor_ref: string;
  national_id_masked: string;
  ip_address: string;
  details: string;
  created_at: string;
}

export interface AdminStats {
  total_bookings: number;
  confirmed_bookings: number;
  pending_bookings: number;
  cancelled_bookings: number;
  rejected_bookings: number;
  occupied_nights_current_year: number;
  total_capacity_nights: number;
  remaining_capacity_nights: number;
  active_villas_count: number;
  occupancy_percent_current_year: number;
  blocked_attempts_count: number;
  current_jalali_year: number;
  by_month: Array<{ month: number; name: string; count: number; nights: number }>;
  by_province: Array<{ province: string; count: number }>;
}
