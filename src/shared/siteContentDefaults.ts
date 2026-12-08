import type { SiteContent } from './types.ts';

export const DEFAULT_SITE_CONTENT: SiteContent = {
  organization_header_title: 'سازمان امور عشایر ایران',
  office_header_subtitle: 'دفتر فناوری اطلاعات، ارتباطات و تحول اداری',
  header_logo_url: '',
  header_left_image_url: '',
  footer_credit_text: 'طراحی و توسعه: مهدی شرافی طهرانی',
  brand_title: 'سامانه جامع رزرو و مدیریت اقامتگاه‌ها',
  nav_villa_label: 'معرفی اقامتگاه',
  nav_booking_label: 'تقویم و رزرو',
  nav_tracking_label: 'پیگیری رزرو',
  nav_rules_label: 'ضوابط اقامت',
  nav_admin_btn_label: 'پنل مدیریت',

  hero_image_url: '/src/assets/images/hero_mashhad_shrine_1796632182547.jpg',
  hero_title: 'سامانه جامع رزرو و مدیریت اقامتگاه‌ها',
  hero_description:
    'امکان مشاهده اقامتگاه‌ها، بررسی ظرفیت و ثبت یا پیگیری رزرو به‌صورت یکپارچه و برخط برای کاربران مجاز فراهم است.',
  hero_cta_primary: 'انتخاب تاریخ و ثبت رزرو',
  hero_cta_secondary: 'پیگیری یا لغو رزرو',
  hero_image_caption_title: 'اقامتگاه‌های قابل رزرو',
  hero_image_caption_subtitle: 'مشاهده امکانات و انتخاب مقصد اقامت',
  kpi_1_label: 'مدت استاندارد هر نوبت',
  kpi_2_label: 'سهمیه سالانه هر همکار',
  kpi_3_label: 'ساعت تحویل و تخلیه',
  kpi_4_label: 'افق تقویم فعال',

  villa_section_kicker: '۰۱. معرفی اقامتگاه',
  villa_address_label: 'نشانی و دسترسی',
  villa_distance_label: 'فاصله / زمان دسترسی',
  villa_capacity_label: 'ظرفیت مجاز',
  villa_bedrooms_label: 'تعداد خواب',
  villa_area_label: 'زیربنا',
  villa_map_link_label: 'مشاهده موقعیت روی نقشه',
  villa_amenities_title: 'امکانات و تجهیزات رفاهی اقامتگاه',
  booking_duration_template: '{nights} شب و {days} روز',
  hero_year_prefix: 'سال',
  kpi_1_value_template: '{nights} شب و {days} روز',
  kpi_2_value_template: '{quota} بار در سال',
  kpi_3_value_template: 'ورود {checkin} / خروج {checkout}',
  kpi_4_value_template: 'تا {days} روز آینده',

  booking_section_kicker: '۰۲. تقویم سالانه و ثبت رزرو',
  booking_section_title: 'انتخاب بازه اقامت در طول سال',
  booking_section_subtitle:
    'روی روز ورود مورد نظر کلیک کنید تا بازه اقامت به‌صورت خودکار بررسی و انتخاب شود.',
  booking_form_title: 'مشخصات همکار و ثبت قطعی',
  booking_form_subtitle:
    'کد ملی برای کنترل سهمیه سالانه الزامی است؛ سایر اطلاعات بر اساس تنظیمات مدیریت دریافت می‌شوند.',
  booking_submit_label: 'تایید و ثبت قطعی رزرو',
  booking_maintenance_title: 'ثبت رزرو جدید موقتاً متوقف است',
  booking_maintenance_desc:
    'سامانه توسط مدیریت در حالت نگهداری قرار گرفته است. برای پیگیری رزروهای قبلی از بخش پیگیری استفاده کنید.',
  receipt_title_confirmed: 'رزرو شما با موفقیت ثبت و قطعی شد',
  receipt_title_pending: 'درخواست رزرو ثبت شد و در انتظار تایید مدیریت است',
  receipt_subtitle:
    'کد رهگیری زیر را برای پیگیری یا ارائه در زمان تحویل اقامتگاه نزد خود نگه دارید.',

  tracking_section_kicker: '۰۳. پیگیری و مدیریت رزرو',
  tracking_section_title: 'استعلام وضعیت یا لغو رزرو',
  tracking_section_desc:
    'برای حفاظت از اطلاعات شخصی همکاران، مشاهده جزئیات رزرو تنها با تطابق هم‌زمان کد ملی و کد رهگیری یا شماره همراه امکان‌پذیر است.',
  tracking_submit_label: 'استعلام رزرو',

  rules_section_kicker: '۰۴. ضوابط و مقررات بهره‌برداری',
  rules_section_title: 'ضوابط و مقررات استفاده از اقامتگاه‌ها',
  rules_items: [
    {
      num: '۰۱',
      title: 'سهمیه یکپارچه سالانه با کد ملی',
      desc: 'هر همکار در طول یک سال شمسی مجاز به ثبت سهمیه مصوب خود است. سامانه هم‌زمان کد ملی، کد پرسنلی و شماره همراه را تطبیق می‌دهد تا سهمیه به‌صورت عادلانه در سراسر کشور توزیع شود.',
    },
    {
      num: '۰۲',
      title: 'ضوابط زمان تحویل و تخلیه',
      desc: 'تحویل اقامتگاه طبق ساعت ورود و تخلیه مطابق ساعت خروج اعلام‌شده انجام می‌گیرد تا زمان کافی برای نظافت و آماده‌سازی بین کاروان‌ها فراهم باشد.',
    },
    {
      num: '۰۳',
      title: 'ارائه کارت شناسایی و کد رهگیری در بدو ورود',
      desc: 'حضور همکار رزروکننده با کارت ملی و کد رهگیری در زمان تحویل کلید الزامی است و واگذاری سهمیه به افراد غیرهمکار مجاز نمی‌باشد.',
    },
    {
      num: '۰۴',
      title: 'لغو به‌موقع و حفظ حق دیگر همکاران',
      desc: 'در صورت تغییر برنامه سفر، لطفاً پیش از مهلت مقرر از بخش پیگیری اقدام به لغو نمایید تا هم تاریخ برای همکاران آزاد شود و هم سهمیه سالانه شما حفظ گردد.',
    },
  ],

  footer_legal_text:
    'مدیریت راهبری و پشتیبانی این سامانه متعلق به دفتر فناوری اطلاعات، ارتباطات و تحول اداری سازمان امور عشایر ایران می‌باشد.',
  footer_support_prefix: 'پشتیبانی سراسری همکاران:',
};
