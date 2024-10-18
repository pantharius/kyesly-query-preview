# FormatKyselyQuery-UI

FormatKyselyQuery-UI is a React-based frontend application designed to format SQL queries from Kysely’s `query.compile()` output. The application allows you to paste a JSON representation of a Kysely query, and it returns the fully formatted and parameterized SQL query with syntax highlighting.

![Screenshot](./screen.png)

## Features

- **JSON Input:** Paste your Kysely JSON output to see the formatted SQL.
- **SQL Highlighting:** Syntax highlighting for easy readability.
- **Clipboard Copy:** Easily copy the formatted SQL to your clipboard.
- **Error Handling:** Displays helpful error messages for invalid JSON inputs.

## Technologies Used

- **React & Next.js:** For building the user interface.
- **Tailwind CSS:** For styling the application.
- **JSON5:** To parse JSON input with comments and relaxed syntax.
- **sql-formatter:** For SQL formatting.
- **Shadcn & Radix UI Components:** For consistent and accessible UI elements.

## Installation

1. Clone the repository:

   ```bash
   git clone https://github.com/your-username/formatkyselyquery-ui.git
   ```

2. Navigate to the project directory:

   ```bash
   cd formatkyselyquery-ui
   ```

3. Install dependencies:

   ```bash
   npm install
   ```

## Running the Application

To start the development server, run:

```bash
npm run dev
```

The application will be accessible at [http://localhost:4567](http://localhost:4567).

## Building for Production

To build the application for production, run:

```bash
npm run build
```

To start the production server:

```bash
npm start
```

## Usage

1. Paste the JSON output of your Kysely query into the left panel.
2. The formatted SQL output will appear in the right panel.
3. Use the "Copy SQL to Clipboard" button to copy the formatted query.

## Dependencies

The project includes the following key dependencies:

- **`next`**: A React framework for building web applications.
- **`json5`**: Allows flexible JSON parsing.
- **`sql-formatter`**: A library for formatting SQL queries.
- **`@shadcn/ui`**: A set of accessible UI components.
- **`@radix-ui/react-*`**: Modular, unstyled components for React.

## Development

This project uses **TypeScript** and **ESLint** for development. To lint the code:

```bash
npm run lint
```

## Contributing

Feel free to open issues or submit pull requests for improvements and features.

## License

This project is licensed under the MIT License.
