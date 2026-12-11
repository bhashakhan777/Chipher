
import { Builder, By, until } from "selenium-webdriver";
import chrome from "selenium-webdriver/chrome.js";
import fs from "node:fs";
import path from "node:path";
import { writeCsvReport } from "../csv-report.js";

// ==========================================
// CONFIGURATION
// ==========================================

const BASE_URL = process.env.CHIPER_BASE_URL;
const TEST_EMAIL = process.env.CHIPER_TEST_EMAIL;
const TEST_PASSWORD = process.env.CHIPER_TEST_PASSWORD;

if (!BASE_URL) {
  throw new Error(
    "Set CHIPER_BASE_URL to your deployed CHiPER URL."
  );
}

const REPORT_DIR = path.resolve("reports");
fs.mkdirSync(REPORT_DIR, { recursive: true });

const options = new chrome.Options();
options.addArguments("--headless=new");
options.addArguments("--no-sandbox");
options.addArguments("--disable-dev-shm-usage");
options.addArguments("--window-size=1440,1000");

let driver;
const results = [];

// ==========================================
// HELPER FUNCTIONS
// ==========================================


async function openLoginPage() {
  await driver.get(BASE_URL);

  // Clear the saved Supabase authentication session.
  await driver.executeScript(`
    localStorage.clear();
    sessionStorage.clear();
  `);

  // Reload without the previous login session.
  await driver.navigate().refresh();

  await driver.wait(
    until.elementLocated(By.css(".login-card")),
    15000
  );
}

async function clickRegister() {
  await driver.findElement(
    By.xpath("//button[normalize-space()='Register']")
  ).click();

  await driver.wait(
    until.elementLocated(
      By.css("input[autocomplete='username']")
    ),
    5000
  );
}

async function fillRegistration(username, email, password) {
  await driver.findElement(
    By.css("input[autocomplete='username']")
  ).sendKeys(username);

  await driver.findElement(
    By.css("input[type='email']")
  ).sendKeys(email);

  await driver.findElement(
    By.css("input[autocomplete='new-password']")
  ).sendKeys(password);
}

async function loginWithTestAccount(password = TEST_PASSWORD) {
  await driver.findElement(
    By.css("input[type='email']")
  ).sendKeys(TEST_EMAIL);

  await driver.findElement(
    By.css("input[autocomplete='current-password']")
  ).sendKeys(password);

  await driver.findElement(
    By.css(".login-submit")
  ).click();
}

// ==========================================
// TEST EXECUTION FUNCTION
// ==========================================

async function runTest(id, category, name, testFunction) {
  const start = Date.now();

  try {
    await openLoginPage();
    await testFunction();

    results.push({
      "Test ID": id,
      Category: category,
      "Test Scenario": name,
      "Expected Result": "The application behaves as expected",
      "Actual Result": "Test completed successfully",
      Status: "PASS",
      "Execution Time (ms)": Date.now() - start,
      Severity: "Medium"
    });

    console.log(`PASS: ${id} - ${name}`);

  } catch (error) {
    results.push({
      "Test ID": id,
      Category: category,
      "Test Scenario": name,
      "Expected Result": "The application behaves as expected",
      "Actual Result": error.message,
      Status: "FAIL",
      "Execution Time (ms)": Date.now() - start,
      Severity: "Medium"
    });

    console.error(`FAIL: ${id} - ${name}`);
    console.error(error.message);
  }
}

// ==========================================
// MAIN TEST SUITE
// ==========================================

async function main() {
  driver = await new Builder()
    .forBrowser("chrome")
    .setChromeOptions(options)
    .build();

  try {

    // ======================================
    // LOGIN PAGE TESTS
    // ======================================

    await runTest(
      "LOGIN-001",
      "Login",
      "Login page loads",
      async () => {
        const heading = await driver.findElement(
          By.css(".login-heading h1")
        ).getText();

        if (heading !== "Welcome back.") {
          throw new Error("Incorrect login heading");
        }
      }
    );

    await runTest(
      "LOGIN-002",
      "Login",
      "Email field is displayed",
      async () => {
        const email = await driver.findElement(
          By.css("input[type='email']")
        );

        if (!(await email.isDisplayed())) {
          throw new Error("Email field is not visible");
        }
      }
    );

    await runTest(
      "LOGIN-003",
      "Login",
      "Password field is displayed",
      async () => {
        const password = await driver.findElement(
          By.css("input[autocomplete='current-password']")
        );

        if (!(await password.isDisplayed())) {
          throw new Error("Password field is not visible");
        }
      }
    );

    await runTest(
      "LOGIN-004",
      "Login",
      "Login button is displayed",
      async () => {
        const button = await driver.findElement(
          By.css(".login-submit")
        );

        if (!(await button.isDisplayed())) {
          throw new Error("Login button is not visible");
        }
      }
    );

    await runTest(
      "LOGIN-005",
      "Login",
      "Email field has email input type",
      async () => {
        const type = await driver.findElement(
          By.css("input[type='email']")
        ).getAttribute("type");

        if (type !== "email") {
          throw new Error("Email input type is incorrect");
        }
      }
    );

    await runTest(
      "LOGIN-006",
      "Login",
      "Password visibility toggle works",
      async () => {
        const password = await driver.findElement(
          By.css("input[autocomplete='current-password']")
        );

        await driver.findElement(
          By.css(".password-toggle")
        ).click();

        const type = await password.getAttribute("type");

        if (type !== "text") {
          throw new Error("Password did not become visible");
        }
      }
    );

    // ======================================
    // REGISTRATION TESTS
    // ======================================

    await runTest(
      "REGISTER-001",
      "Registration",
      "Registration tab opens",
      async () => {
        await clickRegister();

        const heading = await driver.findElement(
          By.css(".login-heading h1")
        ).getText();

        if (heading !== "Create your account.") {
          throw new Error("Registration heading is incorrect");
        }
      }
    );

    await runTest(
      "REGISTER-002",
      "Registration",
      "Username field is displayed",
      async () => {
        await clickRegister();

        const username = await driver.findElement(
          By.css("input[autocomplete='username']")
        );

        if (!(await username.isDisplayed())) {
          throw new Error("Username field is not visible");
        }
      }
    );

    await runTest(
      "REGISTER-003",
      "Registration",
      "Username maximum length is 24",
      async () => {
        await clickRegister();

        const maxLength = await driver.findElement(
          By.css("input[autocomplete='username']")
        ).getAttribute("maxlength");

        if (maxLength !== "24") {
          throw new Error("Username maximum length is incorrect");
        }
      }
    );

    await runTest(
      "REGISTER-004",
      "Registration",
      "Password maximum length is 72",
      async () => {
        await clickRegister();

        const maxLength = await driver.findElement(
          By.css("input[autocomplete='new-password']")
        ).getAttribute("maxlength");

        if (maxLength !== "72") {
          throw new Error("Password maximum length is incorrect");
        }
      }
    );

    await runTest(
      "REGISTER-005",
      "Registration",
      "Short username is rejected",
      async () => {
        await clickRegister();

        await fillRegistration(
          "ab",
          "selenium-test@example.com",
          "TestPassword123"
        );

        await driver.findElement(
          By.css(".login-submit")
        ).click();

        const error = await driver.wait(
          until.elementLocated(By.css(".login-error")),
          5000
        );

        if (!(await error.getText()).includes("Username")) {
          throw new Error("Short username was not rejected");
        }
      }
    );

    await runTest(
      "REGISTER-006",
      "Registration",
      "Invalid username characters are rejected",
      async () => {
        await clickRegister();

        await fillRegistration(
          "test user!",
          "selenium-test@example.com",
          "TestPassword123"
        );

        await driver.findElement(
          By.css(".login-submit")
        ).click();

        const error = await driver.wait(
          until.elementLocated(By.css(".login-error")),
          5000
        );

        if (!(await error.getText()).includes("Username")) {
          throw new Error("Invalid username characters were not rejected");
        }
      }
    );

    await runTest(
      "REGISTER-007",
      "Registration",
      "Password shorter than 8 characters is rejected",
      async () => {
        await clickRegister();

        await fillRegistration(
          "selenium_user",
          "selenium-test@example.com",
          "1234567"
        );

        await driver.findElement(
          By.css(".login-submit")
        ).click();

        const error = await driver.wait(
          until.elementLocated(By.css(".login-error")),
          5000
        );

        if (!(await error.getText()).includes("Password")) {
          throw new Error("Short password was not rejected");
        }
      }
    );

    // Data-driven invalid username variations. The client rejects these
    // before making a Supabase registration request.
    const forbiddenUsernameCharacters = [
      "!", "@", "#", "$", "%", "^", "&", "*", "-", "+", ".", "/",
      ":", ";", "(", ")", "[", "]", "{", "}", "=", "?", "<", ">",
      ",", "~", " "
    ];

    for (let index = 1; index <= 282; index += 1) {
      const variation = String(index).padStart(4, "0");
      const forbiddenCharacter = forbiddenUsernameCharacters[
        (index - 1) % forbiddenUsernameCharacters.length
      ];

      await runTest(
        `REGISTER-INVALID-${variation}`,
        "Registration validation",
        `Username containing a forbidden character is rejected (${variation})`,
        async () => {
          await clickRegister();
          await fillRegistration(
            `invalid${forbiddenCharacter}${variation}`,
            "selenium-test@example.com",
            "TestPassword123"
          );

          await driver.findElement(By.css(".login-submit")).click();

          const error = await driver.wait(
            until.elementLocated(By.css(".login-error")),
            5000
          );

          if (!(await error.getText()).includes("Username")) {
            throw new Error("Forbidden username character was not rejected");
          }
        }
      );
    }

   
await runTest(
  "LOGIN-008",
  "Authentication",
  "Existing account login succeeds",
  async () => {
    await loginWithTestAccount();

    try {
      await driver.wait(
        until.elementLocated(By.css(".app")),
        15000
      );

      const app = await driver.findElement(By.css(".app"));

      if (!(await app.isDisplayed())) {
        throw new Error("Dashboard exists but is not visible");
      }
    } catch (error) {
      const errors = await driver.findElements(
        By.css(".login-error")
      );

      if (errors.length > 0) {
        const message = await errors[0].getText();

        throw new Error(
          `Login failed: ${message}`
        );
      }

      const currentUrl = new URL(await driver.getCurrentUrl());
      throw new Error(
        `Dashboard did not appear. Current URL: ${currentUrl.origin}${currentUrl.pathname}`
      );
    }
  }
);


    // ======================================
    // OTP TEST
    // ======================================

    await runTest(
      "OTP-001",
      "OTP",
      "OTP screen is not exposed before registration",
      async () => {
        const otpFields = await driver.findElements(
          By.css("input[autocomplete='one-time-code']")
        );

        if (otpFields.length !== 0) {
          throw new Error("OTP field unexpectedly appeared");
        }
      }
    );

    // ======================================
    // REAL AUTHENTICATION TESTS
    // ======================================

    if (TEST_EMAIL && TEST_PASSWORD) {

      // Incorrect password test
      await runTest(
        "LOGIN-007",
        "Authentication",
        "Incorrect password is rejected",
        async () => {
          await loginWithTestAccount(
            "DefinitelyWrongPassword123!"
          );

          await driver.wait(
            until.elementLocated(By.css(".login-error")),
            10000
          );

          const error = await driver.findElement(
            By.css(".login-error")
          );

          if (!(await error.isDisplayed())) {
            throw new Error("Incorrect password was not rejected");
          }
        }
      );

      // Successful login test
      await runTest(
        "LOGIN-008",
        "Authentication",
        "Existing account login succeeds",
        async () => {
          await loginWithTestAccount();

          await driver.wait(
            until.elementLocated(By.css(".app")),
            15000
          );

          const app = await driver.findElement(
            By.css(".app")
          );

          if (!(await app.isDisplayed())) {
            throw new Error("Dashboard did not appear");
          }
        }
      );

      // Logout test
      await runTest(
        "LOGIN-009",
        "Authentication",
        "Logout works successfully",
        async () => {
          await loginWithTestAccount();

          await driver.wait(
            until.elementLocated(By.css(".app")),
            15000
          );

          await driver.findElement(
            By.xpath(
              "//button[contains(normalize-space(), 'Logout')]"
            )
          ).click();

          await driver.wait(
            until.elementLocated(By.css(".login-card")),
            15000
          );
        }
      );

    } else {
      console.log(
        "\nSkipping real authentication tests."
      );

      console.log(
        "Set CHIPER_TEST_EMAIL and CHIPER_TEST_PASSWORD to enable them."
      );
    }

  } finally {

    // ======================================
    // SAVE CSV REPORT
    // ======================================

    if (driver) {
      await driver.quit();
    }

    await writeCsvReport(
      path.join(REPORT_DIR, "Selenium-E2E-Report.csv"),
      results
    );
    const passed = results.filter(
      result => result.Status === "PASS"
    ).length;

    const failed = results.filter(
      result => result.Status === "FAIL"
    ).length;

    console.log("\n================================");
    console.log("SELENIUM TEST EXECUTION COMPLETED");
    console.log("================================");
    console.log(`Total: ${results.length}`);
    console.log(`Passed: ${passed}`);
    console.log(`Failed: ${failed}`);
    console.log(
      `Success Rate: ${
        results.length
          ? ((passed / results.length) * 100).toFixed(2)
          : 0
      }%`
    );
    console.log("CSV report: reports/Selenium-E2E-Report.csv");
    if (failed > 0) {
      process.exitCode = 1;
    }
  }
}

// ==========================================
// START TEST EXECUTION
// ==========================================

main().catch(error => {
  console.error("Test execution error:", error);
  process.exitCode = 1;
});
