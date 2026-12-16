# CarpoolBoard

**A mobile ridesharing application designed for college communities.**

CarpoolBoard is a mobile application that helps college students coordinate transportation to campus activities, student organization events, and off-campus destinations. The application connects students who need transportation with drivers who have available seats in their vehicles.

Developed as a final project for the Fall 2026 Mobile App Development course at Southern Methodist University.

## Project Overview

College students without reliable transportation may experience difficulty attending events and activities outside campus. CarpoolBoard addresses this problem by providing a centralized platform for organizing rides, managing passenger requests, and facilitating communication between drivers and riders.

## Key Features

### Driver Experience

- Create and manage ride listings.
- Specify destinations, departure times, pickup locations, and available seats.
- Accept or decline passenger requests.
- Manage confirmed passengers.
- Communicate with riders.

### Rider Experience

- Browse available rides.
- Explore ride locations through an interactive map.
- Request available seats.
- Track passenger request statuses.
- Communicate with drivers.
- Submit driver ratings and reviews.

### Additional Features

- User registration and authentication.
- Password recovery.
- Real-time messaging.
- User profiles.
- Automatic seat availability updates.
- Accessibility settings.
- Interactive ride maps.
- Session management and authentication safeguards.

## Technology Stack

| Technology | Purpose |
|---|---|
| React Native | Mobile application development |
| Expo | Cross-platform development |
| JavaScript | Application logic |
| Supabase | Database and authentication |
| PostgreSQL | Relational data storage |
| Brevo | Account-related email services |
| Jest | Automated testing |
| EAS Build | Android application distribution |
| EAS Update | Application update distribution |
| Git and GitHub | Version control |
| Claude Code | AI-assisted development |

## Application Architecture

CarpoolBoard uses React Native and Expo for its mobile interface, with Supabase providing authentication and shared database functionality.

The application supports separate driver and rider accounts, allowing users to coordinate rides across multiple devices. Database relationships, validation rules, and access policies support the management of ride listings, passenger requests, profiles, reviews, and messages.

## Getting Started

### Prerequisites

- Node.js
- npm
- Expo Go
- A configured Supabase project

### Installation

1. Scan the QR code using Expo Go on a compatible mobile device or click the link.
   
   https://expo.dev/preview/update?message=CarpoolBoard+-+Final+Project+Submission&updateRuntimeVersion=1.1.0&createdAt=2026-12-10T16%3A31%3A29.844Z&slug=exp&projectId=0e5d81b8-c9ef-4e3a-873f-83c78eb6d72c&group=d0b10d3e-bfe0-470c-a781-caf93f588e12
   
   <img width="410" height="408" alt="image" src="https://github.com/user-attachments/assets/9aa1195c-7030-4a76-972f-45e92deda0a4" />

   
2. For Android Users Scan the QR code or click the link.
   
https://expo.dev/accounts/smu-c3-mobile-fall-26/projects/CarpoolBoard/builds/5ae7b9ef-ecc5-482b-82aa-a65602e71238

<img width="518" height="522" alt="image" src="https://github.com/user-attachments/assets/e1f8e7a9-ba2c-4b86-b672-02f922c56c3d" />


## Testing and Quality Assurance

CarpoolBoard underwent iterative development, user testing, automated testing, and interface refinement throughout the semester.

### Final Automated Test Results

| Metric | Result |
|---|---|
| Test suites passed | 16/16 |
| Tests passed | 544/544 |
| Failed tests | 0 |

Run the automated tests using:

```bash
npm test -- --runInBand
```

Testing focused on authentication, ride management, passenger requests, messaging, accessibility, session handling, and application reliability.

The final application was also tested through Expo Go on iOS.

## Build and Deployment

The final project includes:

- Completed mobile application source code.
- Standalone Android APK generated through EAS Build.
- EAS Update published for Android and iOS.
- Web-based showcase demonstration using sample data.

Standalone Android device testing remains pending instructor evaluation.

## Creative Computation Showcase

CarpoolBoard was demonstrated at the Fall 2026 Creative Computation Showcase at Southern Methodist University.

A separate demonstration version was developed using sample data, allowing visitors to explore the application's functionality without creating real transportation arrangements.

CarpoolBoard Showcase Demo Web App
https://carpoolboard--6ejvjfi53w.expo.app/

## Project Status

**Completed — December 2026**

CarpoolBoard represents the culmination of a semester-long mobile application development project. The experience gained through its development will serve as a foundation for future independent software projects.

## Author

**Prince Ezeoma**

Southern Methodist University

Creative Computing — Computer Science Minor

Fall 2026 | Mobile App Development

## Acknowledgments

Special thanks to Professor Courtney Brown, classmates, and user testing participants who provided guidance and feedback throughout the development process.
