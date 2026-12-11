/**
 * Light Dunes Community: the members' workspace at /workspace/* and the owner's
 * admin page at /admin, plus public course and workshop pages. One page app; vercel.json serves index.html for every path.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../index.css";
import App from "./App";
import Admin from "./Admin";
import Showcase from "./Showcase";
import { AUDIENCE_PAGES, AudiencePage, CertificatePage, CoursePage, CoursesPage } from "./Courses";
import { AttendPage, BookingPage, CrewPage, SurveyPage } from "./Bookings";
import { EmbedDates } from "./Workshops";
import { OpenDatesPage, ReviewsPage, SessionsPage, TestimonialPage, TrainerPage, WorkshopsPage } from "./Workshops";
import { PathPage, PathsPage, TeamDashboard } from "./Learning";

/** Public pages for courses and workshops (no sign-in needed to open them). */
function publicPage(path: string) {
  const course = /^\/courses\/([a-z0-9-]{1,40})(?:\/([a-z0-9-]{1,40}))?$/.exec(path);
  if (course) return <CoursePage slug={course[1]} lessonId={course[2]} />;
  const cert = /^\/certificate\/([a-f0-9]{8,32})$/.exec(path);
  if (cert) return <CertificatePage id={cert[1]} />;
  const attend = /^\/workshops\/attend\/([a-f0-9]{8,32})$/.exec(path);
  if (attend) return <AttendPage id={attend[1]} />;
  const survey = /^\/workshops\/survey\/([a-f0-9]{8,32})$/.exec(path);
  if (survey) return <SurveyPage id={survey[1]} />;
  const lp = /^\/paths\/([a-z0-9-]{1,40})$/.exec(path);
  if (lp) return <PathPage slug={lp[1]} />;
  const aud = /^\/for\/(churches|nonprofits|teams)$/.exec(path);
  if (aud) return <AudiencePage aud={aud[1] as keyof typeof AUDIENCE_PAGES} />;
  return {
    "/admin": <Admin />, "/showcase": <Showcase />, "/courses": <CoursesPage />, "/workshops": <WorkshopsPage />, "/workshops/thanks": <TestimonialPage />,
    "/workshops/booking": <BookingPage />, "/workshops/crew": <CrewPage />, "/embed/dates": <EmbedDates />, "/workshops/calendar": <SessionsPage />, "/trainer": <TrainerPage />, "/workshops/dates": <OpenDatesPage />, "/reviews": <ReviewsPage />, "/paths": <PathsPage />, "/teams/dashboard": <TeamDashboard />,
  }[path];
}

createRoot(document.getElementById("community-root")!).render(
  <StrictMode>
    {publicPage(window.location.pathname.replace(/\/+$/, "")) ?? <App />}
  </StrictMode>,
);
