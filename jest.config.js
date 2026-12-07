module.exports = {
  preset: '@react-native/jest-preset',
  moduleNameMapper: {
    '^lucide-react-native$': require.resolve('lucide-react-native'),
  },
  transformIgnorePatterns: [
    'node_modules/(?!(?:react-native|@react-native(?:-community)?|@react-navigation|react-native-safe-area-context|react-native-screens|react-native-svg|react-native-element-dropdown)/)',
  ],
  setupFilesAfterEnv: ['<rootDir>/jest.setup.js'],
  watchman: false,
};
