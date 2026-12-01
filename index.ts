// The app entry (package.json "main"). The location task and the run store's ports must exist before the router mounts anything: when the OS
// starts the app only to deliver a location batch there is no screen, so nothing under src/app runs.
import './src/run/headless'
import 'expo-router/entry'
