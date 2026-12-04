# Contributing

Contributions are always welcome, no matter how large or small!

We want this community to be friendly and respectful to each other. Please follow it in all your interactions with the project. Before contributing, please read the [code of conduct](./CODE_OF_CONDUCT.md).

## Development workflow

This project is a monorepo managed using [Yarn workspaces](https://yarnpkg.com/features/workspaces). It contains the following packages:

- The library package in the root directory.
- An example app in the `example/` directory.

To get started with the project, make sure you have the correct version of [Node.js](https://nodejs.org/) installed. See the [`.nvmrc`](./.nvmrc) file for the version used in this project.

Run `yarn` in the root directory to install the required dependencies for each package:

```sh
yarn
```

> Since the project relies on Yarn workspaces, you cannot use [`npm`](https://github.com/npm/cli) for development without manually migrating.

The [example app](/example/) demonstrates usage of the library. You need to run it to test any changes you make.

It is configured to use the local version of the library, so any changes you make to the library's source code will be reflected in the example app. Changes to the library's JavaScript code will be reflected in the example app without a rebuild, but native code changes will require a rebuild of the example app.

If you want to use Android Studio or Xcode to edit the native code, you can open the `example/android` or `example/ios` directories respectively in those editors. To edit the Objective-C or Swift files, open `example/ios/NabrilaExample.xcworkspace` in Xcode and find the source files at `Pods > Development Pods > @nabrila/react-native`.

To edit the Java or Kotlin files, open `example/android` in Android studio and find the source files at `nabrila-react-native` under `Android`.

You can use various commands from the root directory to work with the project.

To start the packager:

```sh
yarn example start
```

To run the example app on Android:

```sh
yarn example android
```

To run the example app on iOS:

```sh
yarn example ios
```

Make sure your code passes every check CI runs in JavaScript:

```sh
yarn verify
```

Remember to add tests for your change if possible. Run the unit tests by:

```sh
yarn test
```

### Scripts

The `package.json` file contains various scripts for common tasks:

- `yarn`: setup project by installing dependencies.
- `yarn verify`: everything CI checks in JavaScript, in order: the links to the shared core, format, types, lint, architecture, dead code and the tests with their coverage floor.
- `yarn typecheck`: type-check files with TypeScript.
- `yarn lint`: lint with [oxlint](https://oxc.rs/), including the rules of hooks and of refs.
- `yarn format`: format with [Prettier](https://prettier.io/).
- `yarn arch`: check the layers with [dependency-cruiser](https://github.com/sverweij/dependency-cruiser) (`src/core` never imports React or React Native).
- `yarn deadcode`: find unused files, exports and dependencies with [knip](https://knip.dev/).
- `yarn test`: run unit tests with [Jest](https://jestjs.io/); `yarn test:coverage` adds the coverage floor.
- `yarn check:package`: check the package as npm gets it with [publint](https://publint.dev/).
- `swift test --package-path ios-tests`: run the Swift tests on a Mac.
- `cd example/android && ./gradlew :nabrila_react-native:testDebugUnitTest`: run the Kotlin tests.
- `yarn example start`: start the Metro server for the example app.
- `yarn example android`: run the example app on Android.
- `yarn example ios`: run the example app on iOS.

### Sending a pull request

> **Working on your first pull request?** You can learn how from this _free_ series: [How to Contribute to an Open Source Project on GitHub](https://app.egghead.io/playlists/how-to-contribute-to-an-open-source-project-on-github).

When you're sending a pull request:

- Prefer small pull requests focused on one change.
- Verify that linters and tests are passing.
- Review the documentation to make sure it looks good.
- Follow the pull request template when opening a pull request.
- For pull requests that change the API or implementation, discuss with maintainers first by opening an issue.
