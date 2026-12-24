// Sample data built from the Launch Event Plan, generated exactly as the prototype does
// (same seeded random sequence), so every screen shows the same names and numbers.
// Names, phone numbers and vehicle numbers are made up. Phone numbers start with 00000 on purpose.
// Never copy real guests into this file. seed.ts writes it to the database.
import type {
  Guest, GroupKey, TeamMember, Division, Vendor, Task, RunOfShowItem, HamperKit, HamperComponent,
  BudgetLine, Issue, Message, MessageTemplate, ContentPiece, Camera, EquipmentItem, TechCheck, StageCheck,
  ParkingAssignment, ParkingZone, EventInfo, Diet, ShowKind, TaskStatus, Priority, VendorStatus, ContentStatus,
} from '@keynote/shared/types';
import { AREA_DIVISION } from '@keynote/shared/constants';
import { guestZone } from '@keynote/shared/rules';
import { SEATS } from '@keynote/shared/seating';

export function rng(seed: number) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic UUID-shaped ids, from their own random sequence so the data sequence is untouched. */
function idMaker(seed: number) {
  const r = rng(seed);
  const hex = (n: number) => Array.from({ length: n }, () => Math.floor(r() * 16).toString(16)).join('');
  return () => `${hex(8)}-${hex(4)}-4${hex(3)}-${'89ab'[Math.floor(r() * 4)]}${hex(3)}-${hex(12)}`;
}

const FIRST = ['Aarav','Divya','Karthik','Meena','Sanjay','Priya','Vignesh','Harini','Arjun','Nandhini','Rohit','Kavya','Surya','Lakshmi','Ashwin','Swetha','Pranav','Ishita','Dinesh','Anjali','Gokul','Revathi','Manoj','Shruthi','Naveen','Pooja','Hari','Janani','Tarun','Deepika','Vishal','Sneha','Bharath','Mythili','Akash','Sowmya','Kiran','Aishwarya','Ramesh','Nithya','Yuvan','Gayathri','Sibi','Keerthi','Madhan','Ananya','Jeeva','Preethi','Lokesh','Varsha','Adhi','Monisha','Felix','Rhea','Imran','Zoya','Joel','Sana','Dhruv','Tanvi'];
const LAST = ['Raman','Subramani','Krishnan','Iyer','Nair','Pillai','Rajan','Kumar','Selvam','Murugan','Natarajan','Varadharajan','Menon','Das','Ganesh','Bose','Chandran','Anand','Devi','Prakash','Shankar','Ravi','Mohan','Velu','Arun','Balan','Joseph','Thomas','Khan','Sharma'];

const INVITES: Record<GroupKey, number> = { inf: 66, int: 22, biz: 28, fam: 11 };
const RSVP_MIX: Record<GroupKey, [number, number, number]> = { inf: [47, 9, 10], int: [19, 1, 2], biz: [20, 3, 5], fam: [10, 0, 1] };

export const EVENT: EventInfo = { name: 'Wander With Food Launch', date: '2026-11-14', venue: 'Broadway Cinemas, Coimbatore', hallSeats: 120, timeZone: 'Asia/Kolkata' };

const DIVS: { id: string; name: string; call: string; roles: [string, TeamMember['kind']][] }[] = [
  { id: 'lead', name: 'Event leadership', call: '14:00', roles: [['Event producer (calls every cue)', 'BINI'], ['Assistant producer and runner', 'BINI']] },
  { id: 'reg', name: 'Registration and seating', call: '15:15', roles: [['QR check-in', 'BINI'], ['QR check-in', 'BINI'], ['Seat allotment', 'BINI'], ['Seat allotment', 'BINI'], ['Account creation on laptop', 'BINI'], ['Account creation on laptop', 'BINI'], ['Account creation on laptop', 'BINI']] },
  { id: 'ush', name: 'Hall ushers', call: '15:15', roles: [['Usher', 'Intern'], ['Usher', 'Intern'], ['Usher', 'Intern'], ['Usher', 'Intern']] },
  { id: 'stage', name: 'Stage and screen', call: '14:30', roles: [['Stage manager', 'BINI'], ['AV operator (animations, slides, QR)', 'BINI'], ['Backstage assistant (costume, water)', 'BINI'], ["Founder's personal assistant", 'BINI']] },
  { id: 'emcee', name: 'Emcee', call: '15:30', roles: [['Emcee (Founding Program, questions, close)', 'BINI']] },
  { id: 'desk', name: 'Founding Program help desk', call: '15:30', roles: [['App install and OTP help', 'Intern'], ['App install and OTP help', 'Intern'], ['App install and OTP help', 'Intern'], ['QR and form help', 'Intern'], ['QR and form help', 'Intern'], ['Developer lead', 'BINI']] },
  { id: 'cam', name: 'Cameras and recording', call: '14:30', roles: [['Director', 'Vendor'], ['Camera 1 (master wide)', 'Vendor'], ['Camera 2 (speaker medium)', 'Vendor'], ['Camera 3 (speaker close)', 'Vendor'], ['Camera 4 (over the shoulder)', 'Vendor'], ['Camera 5 (audience reactions)', 'Vendor'], ['Data wrangler (card backups)', 'Vendor'], ['Vertical-video operator', 'Vendor']] },
  { id: 'photo', name: 'Photography', call: '15:00', roles: [['Event photographer', 'Vendor'], ['Photo-session photographer', 'Vendor']] },
  { id: 'snl', name: 'Sound and lights', call: '14:30', roles: [['Sound engineer', 'Vendor'], ['Sound assistant', 'Vendor'], ['Lighting technician', 'Vendor']] },
  { id: 'hosp', name: 'Hospitality and hampers', call: '15:00', roles: [['Snack coordinator', 'BINI'], ['Server', 'Vendor'], ['Server', 'Vendor'], ['Hamper desk', 'BINI'], ['Hamper desk', 'BINI'], ['Photo-wall manager', 'BINI']] },
  { id: 'tech', name: 'Tech standby', call: '14:30', roles: [['Developer (sign-ups)', 'BINI'], ['Developer (backend)', 'BINI'], ['Wi-Fi and network engineer', 'Vendor']] },
  { id: 'care', name: 'Guest care and safety', call: '15:00', roles: [['Host for business guests', 'BINI'], ['Host for business guests', 'BINI'], ['Security', 'Vendor'], ['Security', 'Vendor'], ['Parking and logistics', 'BINI']] },
];

const VENDORS: [string, string, VendorStatus, number | null, number, string][] = [
  ['Venue', 'Broadway Cinemas, Coimbatore', 'Quote awaited', null, 21, 'Hall 2:30 to 9:00 PM. Confirm capacity, access time, HDMI input, screen ratio, stage, lights, mics, food policy, parking.'],
  ['Cameras and recording', 'To be shortlisted', 'Enquiry', null, 21, '5 operators, director, data wrangler, vertical operator, capture card, cards and drives.'],
  ['Sound and lights', 'To be shortlisted', 'Enquiry', null, 21, 'Room mix and clean recording mix, 3 lapel mics, 2 roaming handhelds, ambience pair, key and back lights.'],
  ['Photography', 'To be shortlisted', 'Enquiry', null, 21, 'Event photographer plus photo-session photographer; instant prints for influencer hampers.'],
  ['Hampers and printing', 'To be shortlisted', 'Enquiry', 95000, 18, 'Planning estimate of Rs 90,000 to 1,00,000 before branding. Get real quotes.'],
  ['Branding and stage dressing', 'To be shortlisted', 'Enquiry', null, 10, 'Photo wall, standees, signage, QR table cards, lanyards, seat name cards.'],
  ['Snacks and catering', 'To be shortlisted', 'Enquiry', null, 10, 'Snacks and drinks for 100 at 5:30 PM, vegetarian and Jain options, water on stage.'],
  ['Security', 'To be shortlisted', 'Enquiry', null, 14, '2 guards, guest list at the gate, first-aid kit.'],
  ['Emcee', 'To be decided', 'Enquiry', null, 21, 'BINI team member or a hired anchor.'],
  ['Equipment transport', 'To be shortlisted', 'Enquiry', null, 7, 'Load-in 2:30 PM and load-out after 7:50 PM.'],
];

type RawTask = [string, string, number, TaskStatus, Priority?, string?];
const TASKS: RawTask[] = [
  ['Get the written quote from Broadway Cinemas', 'ven', 24, 'Blocked', 'High', 'Waiting on Broadway. Six answers change this plan, see the Venue vendor row.'],
  ['Confirm hall capacity, then fix the guest numbers', 'ven', 24, 'To do', 'High', 'Capacity table is in the plan: 100, 120 or 150 seats.'],
  ['Confirm hall access from 2:30 PM (else rehearse the day before)', 'ven', 24, 'To do', 'High'],
  ['Confirm laptop HDMI input, projector input and screen ratio', 'ven', 21, 'To do', 'High'],
  ['Confirm stage, lighting, microphones and house-light control', 'ven', 21, 'To do'],
  ['Confirm outside-food policy and lobby space for desk, photo wall and snacks', 'ven', 21, 'To do'],
  ['Book the hall, 2:30 to 9:00 PM', 'ven', 21, 'To do', 'High'],
  ['Cinema permits, insurance and permission for tripods and filming', 'ven', 14, 'To do'],
  ['Agree the parking plan inside the theatre area', 'ven', 14, 'To do', 'High'],
  ['Costume-change room confirmed', 'ven', 14, 'To do'],
  ['Shortlist and book camera crew', 'vnd', 21, 'In progress', 'High'],
  ['Book sound and lights', 'vnd', 21, 'To do', 'High'],
  ['Book photographers', 'vnd', 21, 'To do'],
  ['Fix the emcee', 'vnd', 21, 'To do'],
  ['Book security and first-aid cover', 'vnd', 14, 'To do'],
  ['Site visit with camera, sound and lights vendors', 'vnd', 10, 'To do'],
  ['Book snack caterer', 'vnd', 10, 'To do'],
  ['Book equipment transport', 'vnd', 7, 'To do'],
  ['Score and shortlist influencers (7 out of 10 or more)', 'inv', 20, 'In progress', 'High', 'Scorecard: content fit 3, local audience 2, consistency 2, reach 2, professionalism 1.'],
  ['Build the RSVP form (name, handle, phone, three best reels, restaurants visited, diet)', 'inv', 18, 'In progress'],
  ['Design the digital invitation with the parking map', 'inv', 16, 'To do'],
  ['Send invitations (about 130)', 'inv', 14, 'To do', 'High'],
  ['Reminder 1 to everyone who has not replied', 'inv', 7, 'To do'],
  ['RSVP closes, final headcount', 'inv', 5, 'To do', 'High'],
  ['Generate and send WhatsApp QR passes', 'inv', 5, 'To do', 'High'],
  ['Reminder 2 with pass, route and parking', 'inv', 2, 'To do'],
  ['Morning-of reminder', 'inv', 0, 'To do'],
  ['Finalise seating chart and print seat name cards', 'inv', 3, 'To do', 'High'],
  ['Print colour-coded lanyards and badges', 'inv', 4, 'To do'],
  ['Cut the business documentary to 12 minutes', 'con', 14, 'In progress', 'High'],
  ['Produce the 3-minute app intro video', 'con', 14, 'To do', 'High'],
  ['Produce the 8 keynote feature animations (16:9)', 'con', 12, 'In progress', 'High', 'Smart Menu, Spotlight, Explore, Experiences, Explore by Vibe, Plan My Table, Passport perks, Travel Mode.'],
  ['Design the 3 QR slides for the Founding Program', 'con', 10, 'To do'],
  ['Build the Campaigns Portal presentation', 'con', 10, 'To do'],
  ['Arrival teaser loop and end card', 'con', 9, 'To do'],
  ['Freeze all content', 'con', 7, 'To do', 'High'],
  ['Test all content on the cinema equipment', 'con', 3, 'To do', 'High'],
  ['App live in both stores or installable test builds', 'app', 7, 'In progress', 'High'],
  ['Load-test the backend for 100 sign-ups at once', 'app', 7, 'To do', 'High'],
  ['Check SMS OTP provider for burst capacity', 'app', 7, 'To do', 'High'],
  ['Pre-create influencer accounts', 'app', 6, 'To do'],
  ['Campaigns Portal demo account with sample data', 'app', 6, 'To do'],
  ['Short links and QR codes for the three forms, tested from the back row', 'app', 5, 'To do'],
  ['Fallback web form ready', 'app', 5, 'To do'],
  ['Order photo wall, standees, signage and QR table cards', 'brd', 10, 'To do'],
  ['Design and order the hampers (get real quotes)', 'hos', 18, 'To do', 'High'],
  ['Order snacks and drinks for 100, with veg and Jain options', 'hos', 10, 'To do'],
  ['Pack and label hampers by guest name', 'hos', 3, 'To do', 'High'],
  ['Photography and recording release wording, signed at check-in', 'leg', 14, 'To do', 'High', 'Lawyer to confirm. The keynote will be published on YouTube later.'],
  ['Data-collection consent wording for the desk', 'leg', 14, 'To do'],
  ['Music rights for everything used in the videos', 'leg', 14, 'To do'],
  ['Gift-disclosure wording for reviewers (lawyer)', 'leg', 14, 'To do'],
  ['First-aid kit, fire-exit briefing and security briefing', 'saf', 7, 'To do'],
  ['Guest list at the gate, parking map in the invitation', 'saf', 7, 'To do'],
  ['Write the emcee script', 'ppl', 10, 'To do'],
  ['Print the call sheet with every phone number and arrival time', 'ppl', 7, 'To do', 'High'],
  ['Costume and grooming for the camera', 'ppl', 7, 'To do'],
  ['Full keynote rehearsal on the actual screen', 'ppl', 3, 'To do', 'High'],
  ['Team briefing, named lead and deputy for every division', 'ppl', 1, 'To do'],
  ['Thank-you messages to every guest the same night', 'post', -0, 'To do', 'High'],
  ['Deliver photos within 3 days', 'post', -3, 'To do'],
  ['Hand over leftover hampers within a week', 'post', -7, 'To do'],
  ['Enter Founding Reviews and Founding Experiences, create the experience badges', 'post', -5, 'To do', 'High'],
  ['Edit the keynote video', 'post', -5, 'To do', 'High'],
  ['Agree one release week with the influencers', 'post', -1, 'To do'],
  ['Premiere the keynote on YouTube', 'post', -7, 'To do', 'High'],
];

const AGENDA: [string, number, string, string, string, ShowKind][] = [
  ['14:30', 60, 'Crew load-in: cameras, sound, lights, screen playout', 'Production vendors', 'Needs Broadway to grant access from 2:30', 'prep'],
  ['15:30', 25, 'Tech run: intro video, 3 animations, QR slide, mic check, test recording', 'Producer, AV, sound', 'Run the first 10 minutes of the cue sheet end to end', 'prep'],
  ['15:55', 5, 'Team briefing, everyone at their station', 'Producer', '', 'prep'],
  ['16:00', 30, 'Guests arrive: QR pass scan, seat allotment, badge', 'Desk, ushers', 'About 30 seconds per guest; teaser loop plays on screen', 'guest'],
  ['16:30', 5, 'Seating complete, doors soft-close', 'Ushers', 'Late guests are seated at the back', 'guest'],
  ['16:35', 12, 'Business journey documentary (12-minute cut)', 'AV', 'Lights dim', 'show'],
  ['16:47', 5, 'Founder welcome: event summary, phone etiquette, recording notice', 'Founder', '', 'show'],
  ['16:52', 5, 'Founder walks off; costume change; cameras keep rolling', 'Director, backstage', 'Clap marker at 4:55 for the editor', 'show'],
  ['16:57', 3, 'App intro video', 'AV', 'Also covers the costume change if it runs late', 'show'],
  ['17:00', 25, 'Keynote 1, recorded', 'Founder', '22 minutes planned plus 3 minutes of buffer', 'show'],
  ['17:25', 5, 'Closing call to download the app; end card is added later in the edit', 'Founder', '', 'show'],
  ['17:30', 30, 'Break: snacks, app-download help desk', 'Hospitality, help desk', 'Business guests leave from 5:45 with a thank-you gift', 'break'],
  ['18:00', 3, 'Emcee reopens and explains the Founding Program', 'Emcee', '', 'show'],
  ['18:03', 15, 'Founding Reviews', 'Emcee, help desk', 'Influencers review restaurants they have already visited', 'show'],
  ['18:18', 10, 'Founding Experiences (QR on screen)', 'Emcee', 'Must-try Coimbatore experiences', 'show'],
  ['18:28', 10, 'Feedback session (QR on screen)', 'Emcee', 'Features and UI feedback, used as website testimonials', 'show'],
  ['18:38', 5, 'Stretch and reset, lights up', 'Ushers', '', 'break'],
  ['18:43', 15, 'Keynote 2: Campaigns Portal', 'Founder', 'Use the prepared demo account with large text', 'show'],
  ['18:58', 10, 'Questions', 'Founder, emcee', 'Roaming mic', 'show'],
  ['19:08', 40, 'Registration desk, photo session, gift hampers, 1-minute testimonial clips (in parallel)', 'Desk, photographers, hamper team', 'Accounts already created', 'guest'],
  ['19:48', 2, 'Thanks and close', 'Emcee', '', 'show'],
  ['19:50', 70, 'Guests leave, crew load-out', 'Everyone', 'Hall needed until 9:00 PM', 'prep'],
];

const CONTENT: [string, string, ContentStatus][] = [
  ['12-minute documentary cut', 'Video', 'To do'], ['3-minute app intro video', 'Video', 'To do'], ['Arrival teaser loop', 'Loop', 'To do'],
  ['Smart Menu animation', 'Animation', 'In progress'], ['Spotlight animation', 'Animation', 'To do'], ['Explore: price and availability animation', 'Animation', 'To do'], ['Experiences animation', 'Animation', 'To do'],
  ['Explore by vibe animation', 'Animation', 'To do'], ['Plan My Table animation', 'Animation', 'To do'], ['Passport perks comparison animation', 'Animation', 'To do'], ['Travel Mode animation', 'Animation', 'To do'],
  ['QR slide: Founding Reviews', 'Slide', 'To do'], ['QR slide: Founding Experiences', 'Slide', 'To do'], ['QR slide: Feedback', 'Slide', 'To do'],
  ['Campaigns Portal presentation', 'Slides', 'To do'], ['End card with the app link', 'Edit', 'To do'],
];
const CAMS: [string, string, string, string][] = [
  ['1', 'Master wide', 'Rear centre, control-desk riser, tripod', 'Whole stage, screen and front rows. Always records, as the backup of the event'],
  ['2', 'Speaker medium', 'Front left, 15 to 20 degrees off centre', 'Waist-up on the founder, tele-zoom. Main speaker camera'],
  ['3', 'Speaker close', 'Front right, mirroring camera 2', 'Chest-up for emphasis and emotional moments'],
  ['4', 'Over the shoulder', 'Raised on the left side wall, halfway back', 'Founder in profile with the screen behind him'],
  ['5', 'Audience reactions', 'Front aisle, gimbal', 'Laughter, applause, phones raised. Cutaways'],
  ['F', 'Clean screen feed', 'HDMI from the playout laptop into a capture card', 'Full-screen animations and slides with no glare'],
  ['V', 'Vertical camera', 'Roams on a phone gimbal', '9:16 clips for Reels: arrivals, hampers, reactions'],
];
const EQUIP: [string, string][] = [
  ['Cameras', '5 cameras with batteries and spare batteries'], ['Cameras', 'Tripods (3), gimbals (2), raised riser for camera 4'], ['Cameras', 'Capture card, HDMI cables and adapters'], ['Cameras', 'Memory cards (labelled per camera) and 2 backup drives'], ['Cameras', 'Intercom headsets for producer, director, stage, AV, sound'],
  ['Sound', 'Wireless lapel mics (2) and one handheld backup'], ['Sound', 'Roaming handheld microphones (2)'], ['Sound', 'Ambience microphone pair'], ['Sound', 'Mixer, cables, spare batteries'], ['Sound', 'Confidence monitor and presentation clicker'],
  ['Lights', 'Front key light, fill and back light'], ['Lights', 'Flags for keeping light off the screen'],
  ['Screen', 'Playout laptop with all files, plus a backup laptop'], ['Screen', 'Backup copy of all content on a drive'], ['Screen', 'Power strips and extension cords'],
  ['Desk', 'QR-scanning phones or tablets (4) and chargers'], ['Desk', 'Laptops for influencer account creation (3)'], ['Desk', 'Printed guest list at the gate'], ['Desk', 'Seat name cards and colour-coded lanyards'], ['Desk', 'Printed seating chart and call sheets'],
  ['Branding', 'Photo wall, standees, signage, QR table cards'], ['Branding', 'Instant-print camera and paper for the photo session'],
  ['Safety', 'First-aid kit'], ['Safety', 'Fire-exit briefing notes from the cinema'],
  ['Hospitality', 'Water for the stage, glasses'], ['Hospitality', 'Snacks, napkins, trash bags'], ['Hospitality', 'Hamper tables and labelled hamper stock'],
];
const TECH = ['Intro video plays full screen with sound', 'Each keynote animation plays, holds and moves on cleanly', 'QR slides scan from the back row', 'Lapel, spare lapel and both handhelds checked', 'Test recording on every camera, played back for picture, sound and sync', 'Wi-Fi tested with 100 phones', 'House lights dim and come up on cue', 'Clicker and confidence monitor work', 'Backup laptop swaps in within a minute', 'Intercom channel working for producer, director, stage, AV and sound'];
const STAGE: [string, string][] = [['water', 'Water on stage'], ['clicker', 'Presentation clicker and spare batteries'], ['monitor', 'Confidence monitor shows the next slide'], ['lapel', 'Lapel mic tested, spare mic at hand']];

const HAMPER_KITS: HamperKit[] = [
  { key: 'inf', label: 'Influencer and model hamper', group: 'inf', perUnit: 'Rs 1,000 to 1,500', ordered: 60, received: 0, packed: 0 },
  { key: 'int', label: 'Intern kit', group: 'int', perUnit: 'Rs 500 to 800', ordered: 24, received: 0, packed: 0 },
  { key: 'biz', label: 'Business thank-you box', group: 'biz', perUnit: 'Rs 400 to 700', ordered: 20, received: 0, packed: 0 },
  { key: 'fam', label: 'Friends and family gift', group: 'fam', perUnit: 'Rs 300', ordered: 12, received: 0, packed: 0 },
];
const COMPONENTS: [string, string, number][] = [
  ['Branded yellow-and-black tote', 'Influencer', 60], ['Creator mini-kit (phone tripod with mic or ring light)', 'Influencer', 60], ['Coimbatore and Nilgiri treats box', 'Influencer', 60], ['Instant print of their photo', 'Influencer', 60], ['Printed Founding Member card with name', 'Influencer, intern', 84], ['Dining vouchers (2 to 3 per hamper)', 'Influencer', 150],
  ['Wander With Food T-shirt', 'Intern', 24], ['Ambassador card with referral code', 'Intern', 24], ['Participation certificate', 'Intern', 24],
  ['Premium tea or coffee box', 'Business', 20], ['Handwritten thank-you card', 'Business', 20], ['Simple thank-you gift and photo print', 'Friends', 12],
];
const BUDGET: [string, number | null, string][] = [
  ['Venue (Broadway Cinemas)', null, 'Hall 2:30 to 9:00 PM'], ['Cameras and recording', null, 'Crew of 8 plus kit'], ['Sound and lights', null, 'Crew of 3 plus kit'], ['Photography', null, '2 photographers'],
  ['Hampers', 95000, 'Midpoint of the Rs 90,000 to 1,00,000 planning estimate'], ['Branding, print and stage dressing', null, 'Photo wall, standees, lanyards, cards'], ['Snacks and drinks', null, '100 guests plus team'],
  ['Emcee', null, ''], ['Security and first aid', null, ''], ['Transport and miscellaneous', null, ''], ['Contingency (suggested 10%)', null, 'Fill after the quotes are in'],
];
/** Name, audience, days before, status, and the template it sends (none yet for the last two). */
export const COMMS: [string, string, number, Message['status'], string | null][] = [
  ['Invitation with RSVP form', 'All invitees', 14, 'Draft', 'invite'], ['Reminder 1', 'Not yet replied', 7, 'Not sent', 'remind'], ['RSVP closes and pass sent', 'Confirmed', 5, 'Not sent', 'pass'], ['Reminder 2 with route and parking', 'Confirmed', 2, 'Not sent', 'remind'], ['Morning reminder', 'Confirmed', 0, 'Not sent', 'remind'], ['Thank-you message', 'Attended', 0, 'Not sent', 'thanks'], ['Photos delivered', 'Attended', -3, 'Not sent', null], ['Release-week notice for influencers', 'Influencers', -7, 'Not sent', null],
];
export const TEMPLATES: MessageTemplate[] = [
  { key: 'invite', label: 'Invitation', body: 'Hi {name}, you are invited to the private launch of Wander With Food at Broadway Cinemas, Coimbatore, on {date}. Doors open at 4:00 PM. Please RSVP here: {link}. Seats are limited and there are no plus-ones.' },
  { key: 'pass', label: 'Pass message', body: 'Hi {name}, you are confirmed. Your entry pass is attached. Show the QR code at the desk. Doors open at 4:00 PM and close softly at 4:30 PM. Parking map: {link}.' },
  { key: 'remind', label: 'Reminder', body: 'Hi {name}, a reminder: the Wander With Food launch is on {date}. Show your pass at the desk. Please arrive by 4:15 PM.' },
  { key: 'thanks', label: 'Thank-you', body: 'Thank you for being part of the Wander With Food launch, {name}. Your photos arrive within 3 days. We would love your honest review in the app.' },
];
/** A working layout until Broadway confirms the real space; kept in settings, not code. */
export const PARK_ZONES: ParkingZone[] = [
  { id: 'A', label: 'Guest cars', count: 30, prefix: 'A', vip: false },
  { id: 'B', label: 'VIP and speakers', count: 6, prefix: 'V', vip: true },
  { id: 'L', label: 'Vendor loading bay', count: 6, prefix: 'L', vip: false },
  { id: 'H', label: 'Accessible', count: 2, prefix: 'H', vip: false },
];

export interface Db {
  event: EventInfo;
  divisions: Division[];
  guests: Guest[];
  team: TeamMember[];
  vendors: Vendor[];
  tasks: Task[];
  runOfShow: RunOfShowItem[];
  hampers: HamperKit[];
  components: HamperComponent[];
  content: ContentPiece[];
  cameras: Camera[];
  equipment: EquipmentItem[];
  tech: TechCheck[];
  stage: StageCheck[];
  budget: BudgetLine[];
  issues: Issue[];
  messages: (Message & { template: string | null })[];
  parking: ParkingAssignment[];
}

export function sampleData(): Db {
  const R = rng(20261114);
  const newId = idMaker(7);
  const pick = <T,>(a: T[]) => a[Math.floor(R() * a.length)];
  const used = new Set<string>();
  const person = () => {
    let n: string;
    do n = pick(FIRST) + ' ' + pick(LAST);
    while (used.has(n));
    used.add(n);
    return n;
  };
  const ph = () => '+91 00000 ' + String(10000 + Math.floor(R() * 89999));
  const slug = (n: string) => n.toLowerCase().replace(/[^a-z]+/g, '.').replace(/^\.|\.$/g, '');
  const vno = () => 'TN ' + pick(['37', '38', '66', '99']) + ' ' + pick(['AB', 'BC', 'CD', 'DK', 'EF', 'GH']) + ' ' + String(1000 + Math.floor(R() * 8999));
  const SIGNED_AT = '2026-11-01T05:30:00.000Z';

  // guests (call order matches the prototype exactly)
  const guests: Guest[] = [];
  (['inf', 'int', 'biz', 'fam'] as GroupKey[]).forEach((g) => {
    const n = INVITES[g];
    const [c, d] = RSVP_MIX[g];
    for (let i = 1; i <= n; i++) {
      const name = person();
      let role = '';
      if (g === 'biz') role = i <= 12 ? 'Restaurant owner' : i <= 16 ? 'Business or hospitality' : i <= 20 ? 'Model' : i <= 24 ? 'Restaurant owner' : i <= 26 ? 'Business or hospitality' : 'Model';
      if (g === 'inf') role = i <= 30 ? 'Food creator' : i <= 40 ? 'Lifestyle or travel' : i <= 46 ? 'Campus creator' : 'Photographer or videographer';
      let reply: Guest['reply'] = 'confirmed';
      if (i > c && i <= c + d) reply = 'declined';
      else if (i > c + d) reply = (i - c - d) % 4 === 0 ? 'waitlist' : 'pending';
      const phone = ph();
      const handle = g === 'inf' || g === 'int' ? '@' + slug(name).replace(/\./g, '_') : '';
      const followers = g === 'inf' ? Math.round(1200 + R() * 8400) : undefined;
      const score = g === 'inf' ? Math.round(7 + R() * 3) : undefined;
      const diet = pick<Diet>(['Veg', 'Veg', 'Non-veg', 'Non-veg', 'Non-veg', 'Jain']);
      const vtype = reply === 'confirmed' ? (R() < 0.22 ? '4W' : R() < 0.2 ? '2W' : '') : '';
      const release = reply === 'confirmed' && R() < 0.4;
      const guest: Guest = {
        id: newId(), group: g, role, name, phone, handle, followers, score, reply,
        passCode: 'W2F-' + g.toUpperCase() + '-' + String(i).padStart(3, '0'), diet,
        releaseSignedAt: release ? SIGNED_AT : undefined, notes: '',
      };
      if (vtype) guest.vehicle = { type: vtype, number: vno() };
      guests.push(guest);
    }
  });

  // team
  const divisions: Division[] = DIVS.map((d, i) => ({ id: d.id, name: d.name, callTime: d.call, sort: i }));
  const team: TeamMember[] = [];
  DIVS.forEach((d) =>
    d.roles.forEach((r, i) =>
      team.push({ id: newId(), divisionId: d.id, name: person(), role: r[0], kind: r[1], phone: ph(), callTime: d.call, isLead: i === 0, isDeputy: i === 1 && d.roles.length > 2 }),
    ),
  );

  // seats: 86% of each group's confirmed guests, in zone order
  (['inf', 'int', 'biz', 'fam'] as const).forEach((z) => {
    const seats = SEATS.filter((s) => s.zone === z);
    const gs = guests.filter((g) => g.reply === 'confirmed' && guestZone(g) === z);
    const n = Math.round(gs.length * 0.86);
    gs.slice(0, n).forEach((g, i) => {
      if (seats[i]) g.seatId = seats[i].id;
    });
  });

  // parking
  const parking: ParkingAssignment[] = [];
  guests.filter((g) => g.reply === 'confirmed' && g.vehicle?.type === '4W').slice(0, 12)
    .forEach((g, i) => parking.push({ slot: 'A' + String(i + 1).padStart(2, '0'), ownerKind: 'guest', ownerId: g.id, vehicleNumber: g.vehicle?.number }));
  guests.filter((g) => g.reply === 'confirmed' && g.vehicle?.type === '2W').slice(0, 8)
    .forEach((g) => parking.push({ slot: '2W', ownerKind: 'guest', ownerId: g.id, vehicleNumber: g.vehicle?.number }));
  guests.filter((g) => g.role === 'Restaurant owner' && g.reply === 'confirmed').slice(0, 2).forEach((g, i) => {
    g.vehicle = { type: '4W', number: g.vehicle?.number || vno() };
    parking.push({ slot: 'V' + String(i + 1).padStart(2, '0'), ownerKind: 'guest', ownerId: g.id, vehicleNumber: g.vehicle.number });
  });
  team.filter((t) => t.role === 'Director' || t.role === 'Sound engineer')
    .forEach((t, i) => parking.push({ slot: 'L' + String(i + 1).padStart(2, '0'), ownerKind: 'team', ownerId: t.id, vehicleNumber: vno() }));

  const tasks: Task[] = TASKS.map(([title, area, t, status, pri, note]) => {
    const divisionId = AREA_DIVISION[area];
    const lead = team.find((x) => x.divisionId === divisionId && x.isLead);
    return { id: newId(), title, area, daysBefore: t === 0 ? 0 : t, status, priority: pri ?? 'Medium', note: note ?? '', divisionId, ownerId: lead?.id };
  });

  return {
    event: { ...EVENT },
    divisions,
    guests,
    team,
    vendors: VENDORS.map(([category, name, status, quote, daysBefore, notes]) => ({ id: newId(), category, name, contact: '', status, quote, advance: null, daysBefore, notes })),
    tasks,
    runOfShow: AGENDA.map(([start, minutes, segment, who, note, kind]) => ({ id: newId(), start, minutes, segment, who, note, kind })),
    hampers: HAMPER_KITS.map((k) => ({ ...k })),
    components: COMPONENTS.map(([name, usedFor, needed]) => ({ id: newId(), name, usedFor, needed, received: 0 })),
    content: CONTENT.map(([name, kind, status]) => ({ id: newId(), name, kind, status })),
    cameras: CAMS.map(([number, name, position, framing]) => ({ id: newId(), number, name, position, framing, operator: '', card: 'Not formatted' })),
    equipment: EQUIP.map(([category, name]) => ({ id: newId(), category, name, state: 'Not packed' })),
    tech: TECH.map((text) => ({ id: newId(), text, passed: false })),
    stage: STAGE.map(([key, label]) => ({ key, label, done: false })),
    budget: BUDGET.map(([category, planned, note]) => ({ id: newId(), category, planned, paid: null, note })),
    issues: [
      { id: newId(), severity: 'Medium', area: 'Tech', text: 'Wi-Fi weak in the back rows during the tech run', owner: 'Wi-Fi and network engineer', status: 'Resolved', note: 'Moved the access point to the rear wall' },
      { id: newId(), severity: 'High', area: 'Registration', text: 'Guest says they never received a WhatsApp pass', owner: 'QR check-in', status: 'Open', note: 'Look up by name or phone and re-issue from the Guests page' },
    ],
    messages: COMMS.map(([name, to, daysBefore, status, template]) => ({ id: newId(), name, to, daysBefore, status, template })),
    parking,
  };
}

/** Fill in sample arrivals, snacks and hampers up to a given minute (training mode only). */
export function demoActivity(db: Db, uptoMin: number, toIso: (min: number) => string) {
  const r = rng(777);
  const m = uptoMin;
  const conf = db.guests.filter((g) => g.reply === 'confirmed' && !g.deletedAt);
  const taken = () => new Set(db.guests.map((g) => g.seatId).filter(Boolean));
  if (m >= 16 * 60)
    conf.forEach((g) => {
      if (!g.checkedInAt && r() < 0.9) {
        g.checkedInAt = toIso(Math.min(m, 16 * 60 + Math.floor(r() * 30)));
        g.releaseSignedAt = g.releaseSignedAt || g.checkedInAt;
        if (!g.seatId) {
          const t = taken();
          const z = guestZone(g);
          const s = SEATS.find((x) => x.zone === z && !t.has(x.id)) ?? SEATS.find((x) => x.zone === 'buf' && !t.has(x.id));
          if (s) g.seatId = s.id;
        }
      }
    });
  if (m >= 17 * 60 + 30)
    conf.forEach((g) => {
      if (g.checkedInAt && !g.snackServedAt && r() < 0.85) g.snackServedAt = toIso(17 * 60 + 30 + Math.floor(r() * Math.max(1, Math.min(30, m - 17 * 60 - 30))));
    });
  if (m >= 17 * 60 + 45)
    conf.filter((g) => g.group === 'biz' && g.role !== 'Model').forEach((g) => {
      if (g.checkedInAt && !g.hamper && r() < 0.9) g.hamper = { issuedAt: toIso(17 * 60 + 45), issuedBy: 'Host', kit: 'biz' };
    });
  if (m >= 19 * 60 + 8)
    conf.forEach((g) => {
      if (g.checkedInAt && !g.hamper && r() < 0.6) g.hamper = { issuedAt: toIso(19 * 60 + 8 + Math.floor(r() * 20)), issuedBy: 'Hamper desk', kit: g.group === 'inf' || g.role === 'Model' ? 'inf' : g.group };
    });
  const toMinLocal = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
  db.team.forEach((t) => {
    if (!t.arrivedAt && m >= toMinLocal(t.callTime) - 10 && r() < 0.95) t.arrivedAt = toIso(toMinLocal(t.callTime) - Math.floor(r() * 10));
  });
}
