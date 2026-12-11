//! Recursive-descent / Pratt parser for Excel-compatible formulas.

use crate::ast::{BinOp, CellRef, Expr, RangeRef, UnaryOp};
use crate::lexer::{tokenize, Token};
use crate::types::{letters_to_col, FormulaError, MAX_ROW};

/// Parses a formula string (with or without leading `=`) into an AST `Expr`.
pub fn parse_formula(input: &str) -> Result<Expr, FormulaError> {
    let tokens = tokenize(input)?;
    let mut parser = Parser { tokens, pos: 0 };
    if matches!(parser.peek(), Token::Eof) {
        return Ok(Expr::Empty);
    }
    let expr = parser.parse_comparison()?;
    if !matches!(parser.peek(), Token::Eof) {
        return Err(FormulaError::Value);
    }
    Ok(expr)
}

struct Parser {
    tokens: Vec<Token>,
    pos: usize,
}

impl Parser {
    fn peek(&self) -> &Token {
        self.tokens.get(self.pos).unwrap_or(&Token::Eof)
    }

    fn peek_next(&self) -> &Token {
        self.tokens.get(self.pos + 1).unwrap_or(&Token::Eof)
    }

    fn advance(&mut self) -> Token {
        let tok = self.peek().clone();
        if self.pos < self.tokens.len() {
            self.pos += 1;
        }
        tok
    }

    // Precedence level 1 (lowest): = <> < <= > >=
    fn parse_comparison(&mut self) -> Result<Expr, FormulaError> {
        let mut left = self.parse_concat()?;
        loop {
            let op = match self.peek() {
                Token::Eq => BinOp::Eq,
                Token::Ne => BinOp::Ne,
                Token::Lt => BinOp::Lt,
                Token::Le => BinOp::Le,
                Token::Gt => BinOp::Gt,
                Token::Ge => BinOp::Ge,
                _ => break,
            };
            self.advance();
            let right = self.parse_concat()?;
            left = Expr::Binary {
                op,
                left: Box::new(left),
                right: Box::new(right),
            };
        }
        Ok(left)
    }

    // Precedence level 2: &
    fn parse_concat(&mut self) -> Result<Expr, FormulaError> {
        let mut left = self.parse_additive()?;
        while matches!(self.peek(), Token::Amp) {
            self.advance();
            let right = self.parse_additive()?;
            left = Expr::Binary {
                op: BinOp::Concat,
                left: Box::new(left),
                right: Box::new(right),
            };
        }
        Ok(left)
    }

    // Precedence level 3: + -
    fn parse_additive(&mut self) -> Result<Expr, FormulaError> {
        let mut left = self.parse_multiplicative()?;
        loop {
            let op = match self.peek() {
                Token::Plus => BinOp::Add,
                Token::Minus => BinOp::Sub,
                _ => break,
            };
            self.advance();
            let right = self.parse_multiplicative()?;
            left = Expr::Binary {
                op,
                left: Box::new(left),
                right: Box::new(right),
            };
        }
        Ok(left)
    }

    // Precedence level 4: * /
    fn parse_multiplicative(&mut self) -> Result<Expr, FormulaError> {
        let mut left = self.parse_power()?;
        loop {
            let op = match self.peek() {
                Token::Star => BinOp::Mul,
                Token::Slash => BinOp::Div,
                _ => break,
            };
            self.advance();
            let right = self.parse_power()?;
            left = Expr::Binary {
                op,
                left: Box::new(left),
                right: Box::new(right),
            };
        }
        Ok(left)
    }

    // Precedence level 5: ^ (left-associative in Excel)
    fn parse_power(&mut self) -> Result<Expr, FormulaError> {
        let mut left = self.parse_unary()?;
        while matches!(self.peek(), Token::Caret) {
            self.advance();
            let right = self.parse_unary()?;
            left = Expr::Binary {
                op: BinOp::Pow,
                left: Box::new(left),
                right: Box::new(right),
            };
        }
        Ok(left)
    }

    // Precedence level 6: unary + - (Excel gives unary negation higher precedence than ^)
    fn parse_unary(&mut self) -> Result<Expr, FormulaError> {
        match self.peek() {
            Token::Plus => {
                self.advance();
                let inner = self.parse_unary()?;
                Ok(Expr::Unary {
                    op: UnaryOp::Plus,
                    expr: Box::new(inner),
                })
            }
            Token::Minus => {
                self.advance();
                let inner = self.parse_unary()?;
                Ok(Expr::Unary {
                    op: UnaryOp::Minus,
                    expr: Box::new(inner),
                })
            }
            _ => self.parse_postfix(),
        }
    }

    // Precedence level 7: postfix %
    fn parse_postfix(&mut self) -> Result<Expr, FormulaError> {
        let mut expr = self.parse_primary()?;
        while matches!(self.peek(), Token::Percent) {
            self.advance();
            expr = Expr::Percent(Box::new(expr));
        }
        Ok(expr)
    }

    // Precedence level 8: primaries, parenthesized expressions, calls, references
    fn parse_primary(&mut self) -> Result<Expr, FormulaError> {
        match self.advance() {
            Token::Number(n) => Ok(Expr::Number(n)),
            Token::String(s) => Ok(Expr::Text(s)),
            Token::Error(e) => Ok(Expr::Error(e)),
            Token::LParen => {
                let expr = self.parse_comparison()?;
                if !matches!(self.advance(), Token::RParen) {
                    return Err(FormulaError::Value);
                }
                Ok(expr)
            }
            Token::QuotedIdent(sheet_name) => {
                if !matches!(self.advance(), Token::Bang) {
                    return Err(FormulaError::Ref);
                }
                self.parse_ref_or_range(Some(sheet_name))
            }
            Token::Ident(name) => {
                // Sheet-qualified reference: Sheet2!B3 or Sheet2!A1:C10
                if matches!(self.peek(), Token::Bang) {
                    self.advance();
                    return self.parse_ref_or_range(Some(name));
                }

                // Function call: SUM(...)
                if matches!(self.peek(), Token::LParen) {
                    self.advance(); // consume '('
                    let mut args = Vec::new();
                    if !matches!(self.peek(), Token::RParen) {
                        loop {
                            if matches!(self.peek(), Token::Comma | Token::RParen) {
                                args.push(Expr::Empty);
                            } else {
                                args.push(self.parse_comparison()?);
                            }
                            match self.peek() {
                                Token::Comma => {
                                    self.advance();
                                }
                                Token::RParen => break,
                                _ => return Err(FormulaError::Value),
                            }
                        }
                    }
                    if !matches!(self.advance(), Token::RParen) {
                        return Err(FormulaError::Value);
                    }
                    return Ok(Expr::Call {
                        name: name.to_ascii_uppercase(),
                        args,
                    });
                }

                // Boolean literals
                if name.eq_ignore_ascii_case("TRUE") && !matches!(self.peek(), Token::Colon) {
                    return Ok(Expr::Bool(true));
                }
                if name.eq_ignore_ascii_case("FALSE") && !matches!(self.peek(), Token::Colon) {
                    return Ok(Expr::Bool(false));
                }

                // Cell reference or range on current sheet
                let cell = parse_cell_ref(&name, None).ok_or(FormulaError::Name)?;
                self.maybe_parse_range(cell)
            }
            _ => Err(FormulaError::Value),
        }
    }

    fn parse_ref_or_range(&mut self, sheet: Option<String>) -> Result<Expr, FormulaError> {
        let ident = match self.advance() {
            Token::Ident(s) => s,
            _ => return Err(FormulaError::Ref),
        };
        let start = parse_cell_ref(&ident, sheet).ok_or(FormulaError::Ref)?;
        self.maybe_parse_range(start)
    }

    fn maybe_parse_range(&mut self, start: CellRef) -> Result<Expr, FormulaError> {
        if !matches!(self.peek(), Token::Colon) {
            return Ok(Expr::Cell(start));
        }
        self.advance(); // consume ':'
        let end_ident = match self.advance() {
            Token::Ident(s) => {
                // Allow optional redundant sheet prefix? Standard syntax is Sheet2!A1:B10,
                // if next is '!' then it's Sheet2!A1:Sheet2!B10.
                if matches!(self.peek(), Token::Bang) {
                    self.advance();
                    let next_ident = match self.advance() {
                        Token::Ident(t) => t,
                        _ => return Err(FormulaError::Ref),
                    };
                    if let Some(ref s1) = start.sheet {
                        if !s1.eq_ignore_ascii_case(&s) {
                            return Err(FormulaError::Ref);
                        }
                    }
                    next_ident
                } else {
                    s
                }
            }
            _ => return Err(FormulaError::Ref),
        };
        let _ = self.peek_next();
        let end = parse_cell_ref(&end_ident, start.sheet.clone()).ok_or(FormulaError::Ref)?;
        Ok(Expr::Range(RangeRef {
            sheet: start.sheet.clone(),
            start,
            end,
        }))
    }
}

/// Parses an A1-style reference (with optional `$` anchors) into `CellRef`.
pub fn parse_cell_ref(s: &str, sheet: Option<String>) -> Option<CellRef> {
    let bytes = s.as_bytes();
    let mut idx = 0;

    let abs_col = bytes.get(idx) == Some(&b'$');
    if abs_col {
        idx += 1;
    }

    let col_start = idx;
    while idx < bytes.len() && bytes[idx].is_ascii_alphabetic() {
        idx += 1;
    }
    if idx == col_start {
        return None;
    }
    let col_str = &s[col_start..idx];

    let abs_row = bytes.get(idx) == Some(&b'$');
    if abs_row {
        idx += 1;
    }

    let row_start = idx;
    while idx < bytes.len() && bytes[idx].is_ascii_digit() {
        idx += 1;
    }
    if idx == row_start || idx != bytes.len() {
        return None;
    }

    let row_1based: u32 = s[row_start..idx].parse().ok()?;
    if row_1based == 0 {
        return None;
    }
    let row = row_1based - 1;
    if row > MAX_ROW {
        return None;
    }
    let col = letters_to_col(col_str)?;

    Some(CellRef {
        sheet,
        row,
        col,
        abs_row,
        abs_col,
    })
}
